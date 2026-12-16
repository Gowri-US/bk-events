import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';

import 'api_client.dart';
import 'api_exception.dart';

/// Purposes the backend accepts (MEDIA_PURPOSES): bucket, allowed types and size are enforced server-side.
enum MediaPurpose { kycDocument, serviceImage, offlinePaymentProof, chatImage, avatar }

extension on MediaPurpose {
  String get api => switch (this) {
        MediaPurpose.kycDocument => 'KYC_DOCUMENT',
        MediaPurpose.serviceImage => 'SERVICE_IMAGE',
        MediaPurpose.offlinePaymentProof => 'OFFLINE_PAYMENT_PROOF',
        MediaPurpose.chatImage => 'CHAT_IMAGE',
        MediaPurpose.avatar => 'AVATAR',
      };
}

class PickedFile {
  PickedFile(this.name, this.bytes, this.mime);
  final String name;
  final Uint8List bytes;
  final String mime;
}

String? mimeFor(String name) {
  final ext = name.split('.').last.toLowerCase();
  return const {'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp', 'heic': 'image/heic', 'pdf': 'application/pdf'}[ext];
}

/// Opens the system picker (gallery/files; camera via the OS sheet on mobile).
Future<PickedFile?> pickFile({bool imagesOnly = false}) async {
  final f = await FilePicker.pickFile(
    type: FileType.custom,
    allowedExtensions: imagesOnly ? ['jpg', 'jpeg', 'png', 'webp'] : ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
  );
  if (f == null) return null;
  final mime = mimeFor(f.name);
  if (mime == null) throw ApiException(null, 'UNSUPPORTED', 'Choose a JPG, PNG, WebP or PDF file.');
  return PickedFile(f.name, await f.readAsBytes(), mime);
}

/// Takes a photo or picks one from the gallery. Photos are scaled to ≤1600 px / 80% JPEG so uploads stay small and fast.
Future<PickedFile?> pickImage({required bool camera}) async {
  final x = await ImagePicker().pickImage(source: camera ? ImageSource.camera : ImageSource.gallery, maxWidth: 1600, maxHeight: 1600, imageQuality: 80);
  if (x == null) return null;
  final mime = mimeFor(x.name) ?? 'image/jpeg';
  if (!mime.startsWith('image/') || mime == 'image/heic') throw ApiException(null, 'UNSUPPORTED', 'Choose a JPG, PNG or WebP photo.');
  return PickedFile(x.name, await x.readAsBytes(), mime);
}

/// Three-step upload (docs/12 media): presigned PUT bound to type/size/SHA-256 → upload → confirm. Returns the media id.
Future<String> uploadMedia(ApiClient api, MediaPurpose purpose, PickedFile file, {void Function(double progress)? onProgress}) async {
  final sha = sha256.convert(file.bytes).toString();
  final ticket = await api.post<Map<String, dynamic>>('/media/upload-url', body: {
    'purpose': purpose.api,
    'mime': file.mime,
    'size_bytes': file.bytes.length,
    'sha256': sha,
  });
  try {
    // Fail fast when the file server is unreachable instead of spinning for minutes.
    await Dio(BaseOptions(connectTimeout: const Duration(seconds: 15), sendTimeout: const Duration(seconds: 90))).put<void>(
      ticket['upload_url'] as String,
      data: Stream.fromIterable([file.bytes]),
      options: Options(headers: {...(ticket['headers'] as Map).cast<String, Object>(), Headers.contentLengthHeader: file.bytes.length}),
      onSendProgress: (sent, total) => onProgress?.call(total <= 0 ? 0 : sent / total),
    );
  } on DioException catch (e) {
    throw ApiException(null, 'UPLOAD_FAILED', uploadErrorMessage(e));
  }
  await api.post<dynamic>('/media/${ticket['media_id']}/confirm', body: {});
  return ticket['media_id'] as String;
}

/// Turns a failed direct upload into a message that says what actually went wrong.
String uploadErrorMessage(DioException e) {
  final u = e.requestOptions.uri;
  final where = u.hasPort ? '${u.host}:${u.port}' : u.host;
  return switch (e.type) {
    DioExceptionType.connectionTimeout || DioExceptionType.connectionError =>
      "Can't reach the file server ($where). Make sure the phone and the server are on the same network and port ${u.hasPort ? u.port : 443} is open.",
    DioExceptionType.sendTimeout || DioExceptionType.receiveTimeout => 'The upload took too long. Try a smaller photo or a better connection.',
    DioExceptionType.badResponse => 'The file server rejected the upload (${e.response?.statusCode}). Please try again.',
    _ => 'Upload failed. Check your connection and try again.',
  };
}
