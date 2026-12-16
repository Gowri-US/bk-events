import 'dart:async';

import 'package:dio/dio.dart';

import '../auth/token_store.dart';
import '../config.dart';
import 'api_exception.dart';

/// Dio wrapper: bearer token, `X-Vendor-Id`, `Accept-Language`, one refresh-and-retry on 401
/// (refresh tokens rotate, so concurrent 401s share a single refresh call).
class ApiClient {
  ApiClient(this.tokens, {required this.onSignedOut, String? baseUrl})
      : dio = Dio(BaseOptions(
          baseUrl: baseUrl ?? AppConfig.apiBase,
          connectTimeout: const Duration(seconds: 15),
          receiveTimeout: const Duration(seconds: 30),
          headers: {'Accept': 'application/json'},
        )) {
    dio.interceptors.add(InterceptorsWrapper(onRequest: _onRequest, onError: _onError));
  }

  final Dio dio;
  final TokenStore tokens;
  final void Function() onSignedOut;
  String locale = 'en';
  Future<bool>? _refreshing;

  void _onRequest(RequestOptions o, RequestInterceptorHandler h) {
    if (tokens.access != null && o.extra['auth'] != false) o.headers['Authorization'] = 'Bearer ${tokens.access}';
    if (tokens.vendorId != null && o.path.startsWith('/vendor')) o.headers['X-Vendor-Id'] = tokens.vendorId;
    o.headers['Accept-Language'] = locale;
    h.next(o);
  }

  Future<void> _onError(DioException e, ErrorInterceptorHandler h) async {
    final o = e.requestOptions;
    if (e.response?.statusCode == 401 && o.extra['retried'] != true && o.extra['auth'] != false && tokens.refresh != null) {
      if (await _refresh()) {
        o.extra['retried'] = true;
        try {
          return h.resolve(await dio.fetch(o));
        } on DioException catch (err) {
          return h.next(err);
        }
      }
      onSignedOut();
    }
    h.next(e);
  }

  Future<bool> _refresh() {
    return _refreshing ??= () async {
      try {
        final r = await dio.post('/auth/refresh', data: {'refresh_token': tokens.refresh}, options: Options(extra: {'auth': false}));
        await tokens.saveTokens(r.data['access_token'] as String, r.data['refresh_token'] as String);
        return true;
      } catch (_) {
        return false;
      } finally {
        _refreshing = null;
      }
    }();
  }

  Future<T> _wrap<T>(Future<Response<dynamic>> Function() call) async {
    try {
      final r = await call();
      return r.data as T;
    } catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<T> get<T>(String path, {Map<String, dynamic>? query}) =>
      _wrap(() => dio.get(path, queryParameters: query?..removeWhere((_, v) => v == null || v == '')));

  /// [idempotencyKey] is required by money/booking POSTs; reuse the same key when retrying one action.
  Future<T> post<T>(String path, {Object? body, String? idempotencyKey, bool auth = true}) => _wrap(() => dio.post(path,
      data: body,
      options: Options(headers: {'Idempotency-Key': ?idempotencyKey}, extra: {'auth': auth})));

  Future<T> patch<T>(String path, {Object? body}) => _wrap(() => dio.patch(path, data: body));

  Future<T?> put<T>(String path, {Object? body}) => _wrap(() => dio.put(path, data: body));

  Future<T> delete<T>(String path, {Object? body}) => _wrap(() => dio.delete(path, data: body));
}
