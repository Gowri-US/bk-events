import 'package:dio/dio.dart';

/// Backend error envelope `{ error: { code, message, details[{field, issue}] } }` as an exception.
class ApiException implements Exception {
  ApiException(this.status, this.code, this.message, [this.details = const []]);

  final int? status;
  final String code;
  final String message;
  final List<({String field, String issue})> details;

  bool get isConflict => status == 409;
  bool get isUnauthorized => status == 401;

  factory ApiException.from(Object error) {
    if (error is ApiException) return error;
    if (error is DioException) {
      final data = error.response?.data;
      final e = data is Map ? data['error'] : null;
      if (e is Map) {
        final details = (e['details'] as List? ?? const [])
            .whereType<Map>()
            .map((d) => (field: '${d['field']}', issue: '${d['issue']}'))
            .toList();
        return ApiException(error.response?.statusCode, '${e['code'] ?? 'ERROR'}', '${e['message'] ?? 'Something went wrong'}', details);
      }
      if (error.type == DioExceptionType.connectionError || error.type == DioExceptionType.connectionTimeout) {
        return ApiException(null, 'OFFLINE', 'No connection. Check your internet and try again.');
      }
      return ApiException(error.response?.statusCode, 'HTTP_ERROR', 'Something went wrong (${error.response?.statusCode ?? 'network'}).');
    }
    return ApiException(null, 'ERROR', 'Something went wrong.');
  }

  @override
  String toString() => details.isEmpty ? message : '$message (${details.map((d) => '${d.field}: ${d.issue}').join(', ')})';
}
