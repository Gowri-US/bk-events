import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../features/booking/booking_flow_screen.dart';
import '../features/booking/booking_result_screen.dart';
import '../features/bookings/bookings_screens.dart';
import '../features/chat/chat_screens.dart';
import '../features/discovery/favourites_screen.dart';
import '../features/events/events_screens.dart';
import '../features/events/invitation_screen.dart';
import '../features/notifications/notifications.dart';
import '../features/payments/checkout_screen.dart';
import '../features/profile/profile_screens.dart';
import '../features/reviews/write_review_screen.dart';
import '../features/rfq/rfq_screens.dart';
import '../features/service/service_detail_screen.dart';
import '../features/service/vendor_screen.dart';
import '../features/support/support_screens.dart';

/// Tab roots and full-screen routes outside the bottom-nav shell.
Widget eventsTab() => const EventsScreen();
Widget bookingsTab() => const BookingsScreen();
Widget profileTab() => const ProfileScreen();

GoRoute _r(String path, Widget Function(GoRouterState s) b) => GoRoute(path: path, builder: (_, s) => b(s));

final List<RouteBase> moreRoutes = [
  _r('/service/:id', (s) => ServiceDetailScreen(id: s.pathParameters['id']!, heroTag: s.extra is String ? s.extra! as String : null)),
  _r('/service/:id/reviews', (s) => ReviewsScreen(serviceId: s.pathParameters['id']!, title: s.uri.queryParameters['title'])),
  _r('/vendor/:id', (s) => VendorScreen(vendorId: s.pathParameters['id']!, name: s.uri.queryParameters['name'] ?? 'Vendor', fromServiceId: s.uri.queryParameters['service_id'])),
  _r('/favourites', (_) => const FavouritesScreen()),
  // Booking & payment
  _r('/book/:id', (s) => BookingFlowScreen(serviceId: s.pathParameters['id']!)),
  _r('/booking/:id', (s) => BookingDetailScreen(id: s.pathParameters['id']!)),
  _r('/booking/:id/result', (s) => BookingResultScreen(bookingId: s.pathParameters['id']!, status: s.uri.queryParameters['status'] ?? '', code: s.uri.queryParameters['code'] ?? '')),
  _r('/booking/:id/review', (s) => WriteReviewScreen(bookingId: s.pathParameters['id']!, title: s.uri.queryParameters['title'])),
  _r('/booking/:id/dispute', (s) => DisputeScreen(bookingId: s.pathParameters['id']!, code: s.uri.queryParameters['code'])),
  _r('/pay/:id', (s) => CheckoutScreen(bookingId: s.pathParameters['id']!)),
  // Events
  _r('/events/new', (_) => const EventFormScreen()),
  _r('/events/:id', (s) => EventDetailScreen(id: s.pathParameters['id']!)),
  _r('/events/:id/invitation', (s) => InvitationScreen(eventId: s.pathParameters['id']!)),
  _r('/events/:id/edit', (s) => EventFormScreen(id: s.pathParameters['id']!)),
  // Quote requests
  _r('/rfqs', (_) => const RfqListScreen()),
  _r('/rfq/new', (s) {
    final q = s.uri.queryParameters;
    return RfqCreateScreen(categoryId: q['category_id']!, vendorId: q['vendor_id'], vendorName: q['vendor_name'], serviceId: q['service_id']);
  }),
  _r('/rfqs/:id', (s) => RfqDetailScreen(id: s.pathParameters['id']!)),
  // Messages, notifications, support
  _r('/chats', (_) => const ConversationsScreen()),
  _r('/chats/:id', (s) => ChatThreadScreen(id: s.pathParameters['id']!, name: s.uri.queryParameters['name'])),
  _r('/chat/start', (s) {
    final q = s.uri.queryParameters;
    return ChatStartScreen(vendorId: q['vendor_id']!, serviceId: q['service_id'], name: q['name']);
  }),
  _r('/notifications', (_) => const NotificationsScreen()),
  _r('/support', (_) => const SupportScreen()),
  _r('/support/new', (s) => NewTicketScreen(bookingId: s.uri.queryParameters['booking_id'], bookingCode: s.uri.queryParameters['code'])),
  _r('/support/:id', (s) => TicketScreen(id: s.pathParameters['id']!)),
  // Profile
  _r('/profile/edit', (_) => const EditProfileScreen()),
  _r('/profile/addresses', (_) => const AddressesScreen()),
  _r('/profile/notification-settings', (_) => const NotificationSettingsScreen()),
  _r('/profile/delete', (_) => const DeleteAccountScreen()),
];
