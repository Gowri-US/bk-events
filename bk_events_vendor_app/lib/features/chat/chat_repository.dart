import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

import '../../core/api/api_client.dart';
import '../../core/config.dart';
import '../../core/format.dart';
import '../../core/providers.dart';

class Conversation {
  Conversation.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = (j['counterpart'] as Map?)?['name'] as String? ?? 'Customer',
        avatarUrl = (j['counterpart'] as Map?)?['avatar_url'] as String?,
        preview = (j['last_message'] as Map?)?['preview'] as String?,
        lastFromMe = (j['last_message'] as Map?)?['from'] == 'vendor',
        lastAt = parseTime((j['last_message'] as Map?)?['at']),
        unread = (j['unread'] as num? ?? 0).toInt();
  final String id, name;
  final String? avatarUrl, preview;
  final bool lastFromMe;
  final DateTime? lastAt;
  final int unread;
}

class ChatMessage {
  ChatMessage.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        fromMe = j['from'] == 'vendor',
        kind = j['kind'] as String,
        body = j['body'] as String?,
        imageUrl = j['image_url'] as String?,
        payload = (j['payload'] as Map?)?.cast<String, dynamic>(),
        masked = j['masked'] as bool? ?? false,
        readAt = parseTime(j['read_at']),
        at = parseTime(j['at'])!;
  final String id, kind;
  final bool fromMe, masked;
  final String? body, imageUrl;
  final Map<String, dynamic>? payload;
  final DateTime? readAt;
  final DateTime at;
}

class MessagePage {
  MessagePage(this.items, this.before);
  final List<ChatMessage> items; // newest first
  final String? before;
}

class ChatRepository {
  ChatRepository(this.api);
  final ApiClient api;

  Future<List<Conversation>> conversations() async {
    final r = await api.get<Map<String, dynamic>>('/vendor/conversations', query: {'limit': 50});
    return [for (final c in r['data'] as List) Conversation.fromJson(c as Map<String, dynamic>)];
  }

  Future<MessagePage> messages(String id, {String? before}) async {
    final r = await api.get<Map<String, dynamic>>('/vendor/conversations/$id/messages', query: {'before': before, 'limit': 30});
    return MessagePage([for (final m in r['data'] as List) ChatMessage.fromJson(m as Map<String, dynamic>)], (r['page'] as Map)['before'] as String?);
  }

  Future<ChatMessage> sendText(String id, String text) async =>
      ChatMessage.fromJson(await api.post<Map<String, dynamic>>('/vendor/conversations/$id/messages', body: {'kind': 'TEXT', 'body': text}));

  Future<ChatMessage> sendImage(String id, String mediaId) async =>
      ChatMessage.fromJson(await api.post<Map<String, dynamic>>('/vendor/conversations/$id/messages', body: {'kind': 'IMAGE', 'media_id': mediaId}));

  Future<void> markRead(String id) => api.post<dynamic>('/vendor/conversations/$id/read', body: {});
}

final chatRepositoryProvider = Provider((ref) => ChatRepository(ref.watch(apiProvider)));

final conversationsProvider = FutureProvider.autoDispose<List<Conversation>>((ref) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  // Any realtime message refreshes the list (order, preview, unread).
  ref.listen(chatEventsProvider, (_, _) => ref.invalidateSelf());
  return ref.watch(chatRepositoryProvider).conversations();
});

/// Total unread across the first page of conversations (badge on the chat icon).
final unreadChatsProvider = Provider.autoDispose<int>((ref) => ref.watch(conversationsProvider).value?.fold<int>(0, (s, c) => s + c.unread) ?? 0);

/// Booking status change pushed by the server (outbox relay → Socket.IO room `vendor:{id}`).
class BookingEvent {
  BookingEvent.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String?,
        event = j['event'] as String? ?? '',
        status = j['status'] as String?;
  final String id, event;
  final String? code, status;

  /// A brand-new request or booking for this vendor.
  bool get isNew => event == 'booking.submit' || event == 'booking.submit_instant' || event == 'booking.vendor_create';
}

/// Realtime event from the `/ws` gateway.
class ChatEvent {
  ChatEvent(this.type, this.conversationId, this.data);
  final String type; // message:new | message:read | typing
  final String conversationId;
  final Map<String, dynamic> data;
}

/// Socket.IO connection while signed in (docs/08 chat): JWT in `auth.token`; the server joins `vendor:{id}` rooms.
/// Reconnects with the current access token, so a refreshed token is picked up automatically.
class ChatSocket {
  ChatSocket(this._token);
  final String? Function() _token;
  final _events = StreamController<ChatEvent>.broadcast();
  final _bookings = StreamController<BookingEvent>.broadcast();
  final _inbox = StreamController<void>.broadcast();
  io.Socket? _socket;

  /// `notification:new` — something landed in the in-app inbox (the bell refreshes).
  Stream<void> get inboxEvents => _inbox.stream;

  Stream<ChatEvent> get events => _events.stream;

  /// `booking:updated` — new request, awaiting payment, confirmed, cancelled, completed… (lists and badges refresh).
  Stream<BookingEvent> get bookingEvents => _bookings.stream;

  static String get wsOrigin => Uri.parse(AppConfig.apiBase).replace(path: '').toString();

  void connect() {
    if (_socket != null || _token() == null) return;
    final s = io.io(
      wsOrigin,
      io.OptionBuilder().setPath('/ws').setTransports(['websocket']).setAuthFn((cb) => cb({'token': _token()})).enableReconnection().build(),
    );
    for (final type in ['message:new', 'message:read', 'typing']) {
      s.on(type, (data) {
        if (data is Map && data['conversation_id'] is String) {
          _events.add(ChatEvent(type, data['conversation_id'] as String, data.cast<String, dynamic>()));
        }
      });
    }
    s.on('booking:updated', (data) {
      if (data is Map && data['id'] is String) _bookings.add(BookingEvent.fromJson(data.cast<String, dynamic>()));
    });
    s.on('notification:new', (_) => _inbox.add(null));
    _socket = s;
  }

  void typing(String conversationId) => _socket?.emit('typing', {'conversation_id': conversationId});

  void dispose() {
    _socket?.dispose();
    _socket = null;
    _events.close();
    _inbox.close();
    _bookings.close();
  }
}

final chatSocketProvider = Provider<ChatSocket>((ref) {
  final signedIn = ref.watch(sessionProvider.select((s) => s.signedIn));
  final tokens = ref.watch(tokenStoreProvider);
  final socket = ChatSocket(() => tokens.access);
  if (signedIn) socket.connect();
  ref.onDispose(socket.dispose);
  return socket;
});

final chatEventsProvider = StreamProvider<ChatEvent>((ref) => ref.watch(chatSocketProvider).events);

final bookingEventsProvider = StreamProvider<BookingEvent>((ref) => ref.watch(chatSocketProvider).bookingEvents);

/// Re-fetch this provider whenever a booking changes server-side (`booking:updated` over `/ws`).
void refreshOnBookingEvents(Ref ref) => ref.listen(bookingEventsProvider, (_, next) {
      if (next.hasValue) ref.invalidateSelf();
    });

