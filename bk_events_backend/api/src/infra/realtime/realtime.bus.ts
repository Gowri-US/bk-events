import { Global, Injectable, Module } from '@nestjs/common';
import { Subject } from 'rxjs';

/** Something the apps should refresh without polling. `rooms`: `user:{id}` / `vendor:{id}` (see ChatGateway). */
export interface RealtimeEvent {
  rooms: string[];
  type: string;
  payload: Record<string, unknown>;
}

/**
 * In-process bus from domain code to the Socket.IO gateway (`/ws`), so modules don't depend on the gateway.
 * Single API instance for now; with several instances the Socket.IO Redis adapter fans out (docs/08 AD-13).
 */
@Injectable()
export class RealtimeBus {
  readonly events$ = new Subject<RealtimeEvent>();

  emit(e: RealtimeEvent): void {
    if (e.rooms.length) this.events$.next(e);
  }
}

@Global()
@Module({ providers: [RealtimeBus], exports: [RealtimeBus] })
export class RealtimeModule {}
