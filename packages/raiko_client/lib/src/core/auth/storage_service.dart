import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Keeps the signed-in session in the platform's secure storage
/// (Keychain on iOS, encrypted preferences on Android, and on Windows a file
/// only this Windows user can decrypt).
class StorageService {
  StorageService([FlutterSecureStorage storage = const FlutterSecureStorage()])
    : _storage = storage;

  final FlutterSecureStorage _storage;

  static const jwtKey = 'raiko_jwt';
  static const userKey = 'raiko_user';

  Future<void> setJWT(String token) =>
      _storage.write(key: jwtKey, value: token);
  Future<String?> getJWT() => _storage.read(key: jwtKey);

  Future<void> setUserInfo(Map<String, dynamic> info) =>
      _storage.write(key: userKey, value: jsonEncode(info));

  Future<Map<String, dynamic>?> getUserInfo() async {
    final raw = await _storage.read(key: userKey);
    if (raw == null) return null;
    return jsonDecode(raw) as Map<String, dynamic>;
  }

  /// Forgets the session and nothing else.
  Future<void> clearSession() async {
    await _storage.delete(key: jwtKey);
    await _storage.delete(key: userKey);
  }
}
