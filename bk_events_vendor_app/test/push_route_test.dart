import 'package:bk_events_vendor_app/core/push.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('notifications open the right screen', () {
    expect(notificationRoute({'type': 'booking', 'id': 'b1'}), '/bookings/b1');
    expect(notificationRoute({'type': 'conversation', 'id': 'c1'}), '/messages/c1');
    expect(notificationRoute({'type': 'subscription', 'id': 's1'}), '/subscription');
    expect(notificationRoute({'type': 'campaign', 'id': 'x', 'link': '/subscription'}), '/subscription');
    expect(notificationRoute({'type': 'campaign', 'id': 'x', 'link': 'https://example.test'}), isNull);
  });

  test('phone push stays off without a Firebase project', () => expect(PhonePush.configured, isFalse));
}
