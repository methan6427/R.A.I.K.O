import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../network/plain_errors.dart';
import '../settings/raiko_settings_store.dart';
import 'storage_service.dart';

/// A failure to show the user as it is: [message] is already in plain words.
class AuthException implements Exception {
  const AuthException(this.message);

  final String message;

  @override
  String toString() => message;
}

class AuthService {
  AuthService({StorageService? storage, http.Client? client})
    : _storage = storage ?? StorageService(),
      _client = client ?? http.Client();

  final StorageService _storage;
  final http.Client _client;

  static const _timeout = Duration(seconds: 15);
  static const unreachableMessage = unreachableServer;

  Future<String> _baseUrl() async {
    final prefs = await SharedPreferences.getInstance();
    return RaikoSettingsStore.wrap(prefs).server.serverUrl;
  }

  /// Returns the server's confirmation, which asks the user to check their email.
  Future<String> signup(String email, String password) async {
    final response = await _post('/auth/signup', {
      'email': email,
      'password': password,
    });
    if (response.status == 201) {
      return (response.body['message'] as String?) ??
          'Account created. Check your email to verify it.';
    }
    throw AuthException(response.error ?? 'Sign up failed. Try again.');
  }

  /// Stores the session on success; throws [AuthException] otherwise.
  Future<void> login(String email, String password) async {
    final response = await _post('/auth/login', {
      'email': email,
      'password': password,
    });
    final jwt = response.body['jwt'];
    if (response.status == 200 && jwt is String && jwt.isNotEmpty) {
      await _keepSession(jwt, response.body);
      return;
    }
    throw AuthException(response.error ?? 'Sign in failed. Try again.');
  }

  /// Renews the stored session, so people who use the app stay signed in.
  /// Returns false only when the server says the session has ended; a server
  /// that can't be reached, or that fails, leaves it as it is.
  Future<bool> refreshSession() async {
    final token = await _storage.getJWT();
    if (token == null) return false;
    try {
      final response = await _send('POST', '/auth/refresh', token: token);
      // Signed out, or into another account, while the server was answering.
      if (await _storage.getJWT() != token) return true;
      final jwt = response.body['jwt'];
      if (response.status == 200 && jwt is String && jwt.isNotEmpty) {
        await _keepSession(jwt, response.body);
      }
      return response.status != 401;
    } on AuthException {
      return true;
    }
  }

  Future<void> _keepSession(String jwt, Map<String, dynamic> body) async {
    await _storage.setJWT(jwt);
    await _storage.setUserInfo({
      'userId': body['userId'],
      'email': body['email'],
      'isAdmin': body['isAdmin'],
    });
  }

  Future<void> logout() => _storage.clearSession();

  Future<String?> getJWT() => _storage.getJWT();

  Future<bool> isLoggedIn() async {
    final token = await _storage.getJWT();
    return token != null && token.isNotEmpty;
  }

  Future<Map<String, dynamic>?> getUserInfo() => _storage.getUserInfo();

  /// Adds the PC whose claim code was scanned or typed to this account.
  /// Returns the server's confirmation, naming the PC.
  Future<String> claimPc(String code) async {
    final token = await _storage.getJWT();
    if (token == null) throw const AuthException('Sign in again to add a PC.');

    final response = await _post('/api/claims', {'code': code}, token: token);
    if (response.status == 200) {
      return (response.body['message'] as String?) ??
          'The PC is now on your account.';
    }
    if (response.status == 401) throw const AuthException(notSignedIn);
    throw AuthException(response.error ?? 'Could not add the PC. Try again.');
  }

  /// Takes a PC off this account. It can be added again with a new code.
  Future<void> removePc(String id) async {
    final token = await _storage.getJWT();
    if (token == null) throw const AuthException(notSignedIn);

    final response = await _send(
      'DELETE',
      '/api/devices/${Uri.encodeComponent(id)}',
      token: token,
    );
    if (response.status == 200) return;
    if (response.status == 401) throw const AuthException(notSignedIn);
    throw AuthException(
      response.error ?? 'Could not remove the PC. Try again.',
    );
  }

  Future<_Reply> _post(
    String path,
    Map<String, dynamic> body, {
    String? token,
  }) => _send('POST', path, body: body, token: token);

  Future<_Reply> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String? token,
  }) async {
    final request = http.Request(method, Uri.parse('${await _baseUrl()}$path'));
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }

    final http.Response response;
    try {
      response = await _client
          .send(request)
          .then(http.Response.fromStream)
          .timeout(_timeout);
    } on TimeoutException {
      throw const AuthException(unreachableMessage);
    } on SocketException {
      throw const AuthException(unreachableMessage);
    } on http.ClientException {
      throw const AuthException(unreachableMessage);
    }

    if (response.statusCode == 429) {
      final wait = parseRetryAfter(response.headers['retry-after']);
      throw AuthException('Too many attempts. ${retryIn(wait)}');
    }
    try {
      final decoded = jsonDecode(response.body);
      return _Reply(
        response.statusCode,
        decoded is Map<String, dynamic> ? decoded : const {},
      );
    } on FormatException {
      throw AuthException(
        'The server sent an unexpected reply (HTTP ${response.statusCode}).',
      );
    }
  }
}

class _Reply {
  const _Reply(this.status, this.body);

  final int status;
  final Map<String, dynamic> body;

  /// The auth routes answer with `error`; the others with `message`.
  String? get error => (body['error'] ?? body['message']) as String?;
}
