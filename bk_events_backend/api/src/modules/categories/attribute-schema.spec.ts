import { compileAttributeSchema, type AttributeDef } from './attribute-schema.js';
import { compileValidator, toDetails } from './attribute-validator.js';

const attr = (p: Partial<AttributeDef> & Pick<AttributeDef, 'key' | 'dataType'>): AttributeDef => ({
  appliesTo: 'SERVICE',
  isRequired: false,
  isDeprecated: false,
  options: null,
  validation: null,
  ...p,
});

// Realistic auditorium attribute set (docs/03 A4).
const AUDITORIUM: AttributeDef[] = [
  attr({ key: 'seating_capacity', dataType: 'NUMBER', isRequired: true, validation: { integer: true, min: 10, max: 20000 } }),
  attr({ key: 'ac', dataType: 'BOOLEAN', isRequired: true }),
  attr({ key: 'hall_type', dataType: 'SELECT', options: [{ value: 'indoor', label: { en: 'Indoor' } }, { value: 'open_air', label: { en: 'Open air' } }] }),
  attr({ key: 'facilities', dataType: 'MULTISELECT', options: ['parking', 'generator', 'bridal_room'].map((v) => ({ value: v, label: { en: v } })) }),
  attr({ key: 'parking_slots', dataType: 'RANGE' }),
  attr({ key: 'checkin_time', dataType: 'TIME' }),
  attr({ key: 'tour_url', dataType: 'URL' }),
  attr({ key: 'rules', dataType: 'TEXT', validation: { max_length: 20 } }),
  attr({ key: 'old_rating', dataType: 'NUMBER', isRequired: true, isDeprecated: true }),
  attr({ key: 'menu_courses', dataType: 'NUMBER', appliesTo: 'PACKAGE', isRequired: true }),
];

const validate = compileValidator(compileAttributeSchema(AUDITORIUM, 'SERVICE'));

describe('category attribute schema', () => {
  it('accepts a valid auditorium listing', () => {
    const ok = validate({
      seating_capacity: 800,
      ac: true,
      hall_type: 'indoor',
      facilities: ['parking', 'generator'],
      parking_slots: { min: 100, max: 150 },
      checkin_time: '06:30',
      tour_url: 'https://kuula.co/share/abc',
      rules: 'No fireworks',
    });
    expect(validate.errors).toBeNull();
    expect(ok).toBe(true);
  });

  it('reports each problem with an attributes.* field path', () => {
    validate({
      seating_capacity: 25000.5,
      hall_type: 'rooftop',
      facilities: ['parking', 'parking'],
      parking_slots: { min: 1 },
      checkin_time: '25:00',
      tour_url: 'http://insecure.example',
      rules: 'x'.repeat(21),
      wifi: true,
    });
    const fields = toDetails(validate.errors).map((d) => d.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        'attributes.ac', // required missing
        'attributes.seating_capacity',
        'attributes.hall_type',
        'attributes.facilities',
        'attributes.parking_slots.max',
        'attributes.checkin_time',
        'attributes.tour_url',
        'attributes.rules',
        'attributes.wifi',
      ]),
    );
    expect(toDetails(validate.errors).find((d) => d.field === 'attributes.wifi')?.issue).toBe('unknown attribute');
  });

  it('keeps deprecated attributes valid but optional', () => {
    expect(validate({ seating_capacity: 100, ac: false })).toBe(true);
    expect(validate({ seating_capacity: 100, ac: false, old_rating: 4 })).toBe(true);
  });

  it('separates targets: package attributes are not service attributes', () => {
    expect(validate({ seating_capacity: 100, ac: false, menu_courses: 3 })).toBe(false);
    const pkg = compileValidator(compileAttributeSchema(AUDITORIUM, 'PACKAGE'));
    expect(pkg({ menu_courses: 3 })).toBe(true);
    expect(pkg({})).toBe(false);
  });

  it('rejects non-integers when integer is set', () => {
    expect(validate({ seating_capacity: 100.5, ac: true })).toBe(false);
  });
});
