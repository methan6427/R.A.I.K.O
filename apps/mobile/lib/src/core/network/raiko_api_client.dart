import 'dart:convert';
import 'dart:io';

import '../config/raiko_backend_config.dart';
import 'plain_errors.dart';
import 'raiko_backend_models.dart';

class RaikoApiClient {
  RaikoApiClient({required RaikoBackendConfig config}) : _config = config;

  RaikoBackendConfig _config;

  /// The signed-in account's token, used when Settings has no shared token.
  String sessionToken = '';

  void updateConfig(RaikoBackendConfig nextConfig) {
    _config = nextConfig;
  }

  Future<RaikoOverviewSnapshot> fetchOverview() async {
    final json = await _getJson('/api/overview');
    return RaikoOverviewSnapshot.fromJson(json);
  }

  Future<List<RaikoDeviceInfo>> fetchDevices() async {
    final json = await _getJson('/api/devices');
    return _decodeDevices(json['devices']);
  }

  Future<List<RaikoAgentInfo>> fetchAgents() async {
    final json = await _getJson('/api/agents');
    return _decodeAgents(json['agents']);
  }

  Future<List<RaikoActivityInfo>> fetchActivity() async {
    final json = await _getJson('/api/activity');
    return _decodeActivity(json['activity']);
  }

  Future<List<RaikoCommandInfo>> fetchCommands() async {
    final json = await _getJson('/api/commands');
    return _decodeCommands(json['commands']);
  }

  static const _timeout = Duration(seconds: 15);

  /// Throws [RaikoHttpException] for an answer that isn't a success; the
  /// other failures (no network, too slow) come out as dart:io's own.
  Future<Map<String, dynamic>> _getJson(String path) async {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final request = await client.getUrl(_resolve(path));
      _applyRequestHeaders(request);
      final response = await request.close().timeout(_timeout);
      return await _readJson(response, path).timeout(_timeout);
    } finally {
      client.close();
    }
  }

  Future<Map<String, dynamic>> _readJson(
    HttpClientResponse response,
    String path,
  ) async {
    final responseBody = await response.transform(utf8.decoder).join();
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw RaikoHttpException(
        response.statusCode,
        serverMessage: _decodeErrorMessage(responseBody),
        retryAfter: parseRetryAfter(
          response.headers.value(HttpHeaders.retryAfterHeader),
        ),
      );
    }

    if (responseBody.isEmpty) {
      return <String, dynamic>{};
    }

    final decoded = jsonDecode(responseBody);
    if (decoded is Map<String, dynamic>) {
      return decoded;
    }
    if (decoded is Map) {
      return decoded.cast<String, dynamic>();
    }

    throw FormatException('Expected a JSON object from $path.');
  }

  void _applyRequestHeaders(HttpClientRequest request) {
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');

    final shared = _config.authToken.trim();
    final token = shared.isNotEmpty ? shared : sessionToken.trim();
    if (token.isNotEmpty) {
      request.headers.set('x-raiko-token', token);
    }
  }

  Uri _resolve(String path) {
    return Uri.parse(_config.baseHttpUrl).resolve(path);
  }

  String? _decodeErrorMessage(String responseBody) {
    if (responseBody.isEmpty) {
      return null;
    }

    try {
      final decoded = jsonDecode(responseBody);
      if (decoded is Map<String, dynamic>) {
        return decoded['error'] as String? ?? decoded['message'] as String?;
      }
      if (decoded is Map) {
        final json = decoded.cast<String, dynamic>();
        return json['error'] as String? ?? json['message'] as String?;
      }
    } on FormatException {
      // Not JSON (a proxy's HTML page, say): nothing worth showing.
      return null;
    }

    return null;
  }

  List<RaikoDeviceInfo> _decodeDevices(dynamic source) {
    final json = <String, dynamic>{'devices': source};
    return RaikoOverviewSnapshot.fromJson(json).devices;
  }

  List<RaikoAgentInfo> _decodeAgents(dynamic source) {
    final json = <String, dynamic>{'agents': source};
    return RaikoOverviewSnapshot.fromJson(json).agents;
  }

  List<RaikoActivityInfo> _decodeActivity(dynamic source) {
    final json = <String, dynamic>{'activity': source};
    return RaikoOverviewSnapshot.fromJson(json).activity;
  }

  List<RaikoCommandInfo> _decodeCommands(dynamic source) {
    final json = <String, dynamic>{'commands': source};
    return RaikoOverviewSnapshot.fromJson(json).commands;
  }
}
