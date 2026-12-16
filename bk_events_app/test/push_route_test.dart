import 'package:bk_events_app/core/push.dart';
import 'package:bk_events_app/features/notifications/notifications.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('notifications open the right screen', () {
    expect(notificationRoute({'type': 'booking', 'id': 'b1', 'code': 'BK-1'}), '/booking/b1');
    expect(notificationRoute({'type': 'conversation', 'id': 'c1'}), '/chats/c1');
    expect(notificationRoute({'type': 'campaign', 'id': 'x', 'link': '/search'}), '/search');
    expect(notificationRoute({'type': 'campaign', 'id': 'x'}), isNull);
    expect(notificationRoute({'type': 'campaign', 'id': 'x', 'link': 'https://example.test'}), isNull);
  });

  test('inbox item reads the optional picture', () {
    InboxItem item(Map<String, dynamic> data) => InboxItem.fromJson({'id': 'n', 'event': 'campaign', 'title': 'T', 'body': 'B', 'data': data, 'read': false, 'at': '2026-12-16T06:00:00Z'});
    expect(item({'image_url': 'http://h/i.png'}).imageUrl, 'http://h/i.png');
    expect(item({}).imageUrl, isNull);
  });

  test('phone push stays off without a Firebase project', () => expect(PhonePush.configured, isFalse));
}
