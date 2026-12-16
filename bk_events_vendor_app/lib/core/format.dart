import 'package:intl/intl.dart';

/// `{ amount_minor, currency, formatted }` from the API. Money is never computed from floats client-side.
class Money {
  const Money(this.amountMinor, this.formatted);
  final int amountMinor;
  final String formatted;

  /// One total in Indian ₹ style (₹1,23,456), always formatted here from paise so every screen matches.
  static Money? fromJson(Object? j) {
    if (j is! Map) return null;
    final minor = j['amount_minor'] is num ? (j['amount_minor'] as num).toInt() : int.tryParse('${j['amount_minor']}') ?? 0;
    return Money(minor, rupees(minor));
  }
  static Money zero() => const Money(0, '₹0');
}

final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
final _inr2 = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);

String rupees(int minor) => minor % 100 == 0 ? _inr.format(minor ~/ 100) : _inr2.format(minor / 100);

/// All business times are shown in IST regardless of the device zone.
DateTime toIst(DateTime t) => t.toUtc().add(const Duration(hours: 5, minutes: 30));
DateTime? parseTime(Object? v) => v == null ? null : DateTime.parse('$v');

String fmtDateTime(DateTime? t) => t == null ? '—' : DateFormat('d MMM yyyy, h:mm a').format(toIst(t));
String fmtDate(DateTime? t) => t == null ? '—' : DateFormat('d MMM yyyy').format(toIst(t));
String fmtDay(DateTime? t) => t == null ? '—' : DateFormat('EEE, d MMM').format(toIst(t));
String fmtTime(DateTime? t) => t == null ? '—' : DateFormat('h:mm a').format(toIst(t));
String ymd(DateTime istDay) => DateFormat('yyyy-MM-dd').format(istDay);

String humanize(String? v) {
  if (v == null || v.isEmpty) return '—';
  final s = v.toLowerCase().replaceAll('_', ' ');
  return s[0].toUpperCase() + s.substring(1);
}

/// "2 h 15 m left" / "overdue" for SLA countdowns.
String timeLeft(DateTime? until, {DateTime? now}) {
  if (until == null) return '';
  final d = until.difference(now ?? DateTime.now());
  if (d.isNegative) return 'overdue';
  if (d.inHours >= 24) return '${d.inDays} d ${d.inHours % 24} h left';
  if (d.inHours >= 1) return '${d.inHours} h ${d.inMinutes % 60} m left';
  return '${d.inMinutes} m left';
}
