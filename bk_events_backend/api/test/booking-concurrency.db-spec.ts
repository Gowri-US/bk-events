/**
 * Double-booking races against a REAL migrated PostgreSQL (docs/16 §21.2 T2/T3, §21.3 catering).
 * Run: INTEGRATION_DATABASE_URL=postgresql://bk:bk@localhost:5432/bk_events npm run test:db
 * (after `npm run deps:up && npm run db:migrate`). Skipped when the variable is unset.
 * Each attempt uses its own pooled connection + transaction, so the races are genuine.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const url = process.env.INTEGRATION_DATABASE_URL;

describe.skipIf(!url)('booking concurrency (PostgreSQL)', () => {
  let pool: pg.Pool;
  const userId = randomUUID();
  const vendorId = randomUUID();
  const hallId = randomUUID();
  const kitchenId = randomUUID();

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 30 });
    await pool.query(`INSERT INTO users (id, phone, updated_at) VALUES ($1, $2, now())`, [userId, `+9199${Date.now().toString().slice(-8)}`]);
    await pool.query(
      `INSERT INTO vendors (id, owner_user_id, business_name, slug, legal_type, status, updated_at)
       VALUES ($1, $2, 'Concurrency Test Hall', $3, 'COMPANY', 'ACTIVE', now())`,
      [vendorId, userId, `ct-${vendorId}`],
    );
    await pool.query(
      `INSERT INTO resources (id, vendor_id, resource_type, name, capacity_mode, updated_at) VALUES
         ($1, $3, 'HALL', 'Hall', 'EXCLUSIVE', now()), ($2, $3, 'KITCHEN', 'Kitchen', 'QUANTITY', now())`,
      [hallId, kitchenId, vendorId],
    );
    await pool.query(`INSERT INTO resource_inventory (resource_id, inv_date, total_qty, updated_at) VALUES ($1, '2026-12-20', 1000, now())`, [kitchenId]);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM resource_allocations WHERE resource_id = ANY($1::uuid[])`, [[hallId, kitchenId]]);
    await pool.query(`DELETE FROM resource_inventory WHERE resource_id = $1`, [kitchenId]);
    await pool.query(`DELETE FROM resources WHERE vendor_id = $1`, [vendorId]);
    await pool.query(`DELETE FROM vendors WHERE id = $1`, [vendorId]);
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await pool.end();
  });

  async function inTx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  const hold = (range: string) =>
    inTx((c) =>
      c.query(
        `INSERT INTO resource_allocations (resource_id, status, service_range, blocked_range, expires_at, updated_at)
         VALUES ($1, 'HELD', $2::tstzrange, $2::tstzrange, now() + interval '30 minutes', now())`,
        [hallId, range],
      ),
    );

  it('T3: 100 simultaneous holds on the same evening slot → exactly 1 wins, 99 get exclusion violations', async () => {
    const results = await Promise.allSettled(Array.from({ length: 100 }, () => hold('[2026-12-20T09:30:00Z,2026-12-20T17:30:00Z)')));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const conflicts = results.filter((r) => r.status === 'rejected' && (r.reason as { code?: string }).code === '23P01');
    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(99);

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM resource_allocations WHERE resource_id = $1 AND status IN ('HELD','CONFIRMED')`, [hallId]);
    expect(rows[0].n).toBe(1);
  });

  it('T4/T5: buffers and full-day ranges overlap the held evening; adjacent ranges do not', async () => {
    await expect(hold('[2026-12-20T00:30:00Z,2026-12-20T17:30:00Z)')).rejects.toMatchObject({ code: '23P01' }); // full day
    await expect(hold('[2026-12-20T17:30:00Z,2026-12-20T18:30:00Z)')).resolves.toBeTruthy(); // half-open: touching end is fine
  });

  it('released allocations stop blocking (hold expiry / cancellation)', async () => {
    await pool.query(`UPDATE resource_allocations SET status = 'RELEASED' WHERE resource_id = $1`, [hallId]);
    await expect(hold('[2026-12-20T09:30:00Z,2026-12-20T17:30:00Z)')).resolves.toBeTruthy();
  });

  it('catering: capacity 1000, three parallel 400-plate holds → exactly 2 succeed, counters never exceed total', async () => {
    const take = () =>
      inTx((c) =>
        c.query(
          `UPDATE resource_inventory SET held_qty = held_qty + 400, version = version + 1
            WHERE resource_id = $1 AND inv_date = '2026-12-20' AND total_qty - held_qty - confirmed_qty - blocked_qty >= 400
           RETURNING id`,
          [kitchenId],
        ),
      );
    const results = await Promise.all([take(), take(), take()]);
    expect(results.filter((r) => r.rowCount === 1)).toHaveLength(2);
    const { rows } = await pool.query(`SELECT held_qty FROM resource_inventory WHERE resource_id = $1`, [kitchenId]);
    expect(rows[0].held_qty).toBe(800);

    // The CHECK constraint is the last line of defence even for a buggy unconditional update.
    await expect(pool.query(`UPDATE resource_inventory SET held_qty = 1200 WHERE resource_id = $1`, [kitchenId])).rejects.toMatchObject({ code: '23514' });
  });
});
