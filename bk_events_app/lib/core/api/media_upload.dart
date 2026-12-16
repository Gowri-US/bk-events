import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';

import 'api_client.dart';
import 'api_exception.dart';

/// Purposes the backend accepts (MEDIA_PURPOSES): bucket, allowed types and size are enforced server-side.
enum MediaPurpose { avatar, reviewImage, chatImage, supportAttachment }

extension on MediaPurpose {
  String get api => switch (this) {
        MediaPurpose.avatar => 'AVATAR',
        MediaPurpose.reviewImage => 'REVIEW_IMAGE',
        MediaPurpose.chatImage => 'CHAT_IMAGE',
        MediaPurpose.supportAttachment => 'SUPPORT_ATTACHMENT',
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

/// Three-step upload (docs/12 media): presigned PUT bound to type/size/SHA-256 → upload → confirm.
/// Returns the media id and, for public purposes (avatar, review photos), its URL.
Future<({String id, String? url})> uploadMedia(ApiClient api, MediaPurpose purpose, PickedFile file, {void Function(double progress)? onProgress}) async {
  final sha = sha256.convert(file.bytes).toString();
  final ticket = await api.post<Map<String, dynamic>>('/media/upload-url', body: {
    'purpose': purpose.api,
    'mime': file.mime,
    'size_bytes': file.bytes.length,
    'sha256': sha,
  });
  try {
    await Dio().put<void>(
      ticket['upload_url'] as String,
      data: Stream.fromIterable([file.bytes]),
      options: Options(headers: {...(ticket['headers'] as Map).cast<String, Object>(), Headers.contentLengthHeader: file.bytes.length}),
      onSendProgress: (sent, total) => onProgress?.call(total <= 0 ? 0 : sent / total),
    );
  } catch (e) {
    throw ApiException(null, 'UPLOAD_FAILED', 'Upload failed. Check your connection and try again.');
  }
  final confirmed = await api.post<Map<String, dynamic>>('/media/${ticket['media_id']}/confirm', body: {});
  return (id: ticket['media_id'] as String, url: confirmed['url'] as String?);
}
