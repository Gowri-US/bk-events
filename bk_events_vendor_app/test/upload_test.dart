import 'package:bk_events_vendor_app/core/api/media_upload.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

DioException err(DioExceptionType type, {int? status}) => DioException(
      requestOptions: RequestOptions(path: 'http://192.168.1.10:9000/bk-private/kyc/x.png'),
      type: type,
      response: status == null ? null : Response(requestOptions: RequestOptions(), statusCode: status),
    );

void main() {
  test('unreachable file server names the host:port so the cause is clear', () {
    final m = uploadErrorMessage(err(DioExceptionType.connectionTimeout));
    expect(m, contains('192.168.1.10:9000'));
    expect(m, contains("Can't reach the file server"));
    expect(uploadErrorMessage(err(DioExceptionType.connectionError)), contains("Can't reach the file server"));
  });

  test('a rejected upload says so with the status code', () {
    expect(uploadErrorMessage(err(DioExceptionType.badResponse, status: 403)), contains('403'));
  });

  test('a slow upload says it timed out', () {
    expect(uploadErrorMessage(err(DioExceptionType.sendTimeout)), contains('too long'));
  });
}
