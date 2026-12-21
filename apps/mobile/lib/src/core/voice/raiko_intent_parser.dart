import 'dart:convert';
import 'dart:io';

import '../config/raiko_backend_config.dart';
import '../network/plain_errors.dart';
import 'voice_models.dart';

class RaikoIntentParser {
  late RaikoBackendConfig _server;
  late Future<String?> Function() _readSession;
  // Null until initialize(): dispose() may run first (the engine is torn down
  // before the server is known), and must not throw then.
  HttpClient? _httpClient;

  /// [readSession] gives the signed-in account's token for each request.
  void initialize(
    RaikoBackendConfig server,
    Future<String?> Function() readSession,
  ) {
    _server = server;
    _readSession = readSession;
    _httpClient ??= HttpClient();
  }

  Future<RaikoIntent> parse(
    String transcribedText,
    List<String> availableAgents,
    String userName,
  ) async {
    final client = _httpClient;
    if (client == null) {
      throw StateError('initialize() was not called');
    }
    final request = await client.postUrl(
      Uri.parse('${_server.serverUrl}/api/intent-parse'),
    );
    request.headers.contentType = ContentType.json;
    final session = await _readSession();
    if (session != null) {
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $session');
    }
    request.write(
      jsonEncode({
        'text': transcribedText,
        'agents': availableAgents,
        'userName': userName,
      }),
    );

    final response = await request.close().timeout(const Duration(seconds: 30));
    if (response.statusCode != 200) {
      await response.drain<void>();
      throw RaikoHttpException(response.statusCode);
    }
    final json =
        jsonDecode(await response.transform(utf8.decoder).join())
            as Map<String, dynamic>;
    return RaikoIntent(
      command: json['command'] as String? ?? 'ask_clarification',
      targetAgent: json['targetAgent'] as String? ?? 'all',
      confidence: (json['confidence'] as num? ?? 0).toDouble(),
    );
  }

  Future<void> dispose() async {
    _httpClient?.close();
    _httpClient = null;
  }
}
