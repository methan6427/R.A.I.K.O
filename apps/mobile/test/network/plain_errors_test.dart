import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:raiko_mobile/src/core/auth/auth_service.dart';
import 'package:raiko_mobile/src/core/config/raiko_backend_config.dart';
import 'package:raiko_mobile/src/core/network/plain_errors.dart';
import 'package:raiko_mobile/src/core/network/raiko_ws_client.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A local stand-in for the RAIKO server that gives one fixed answer.
Future<HttpServer> serve(
  int status,
  Object? body, {
  Map<String, String> headers = const {},
}) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((request) {
    request.response.statusCode = status;
    headers.forEach(request.response.headers.set);
    request.response.headers.contentType = ContentType.json;
    request.response.write(body is String ? body : jsonEncode(body));
    request.response.close();
  });
  return server;
}

RaikoWsClient clientFor(HttpServer server) => RaikoWsClient(
  deviceId: 'phone',
  deviceName: 'Phone',
  platform: 'android',
  kind: 'mobile',
  initialConfig: RaikoBackendConfig.defaults.copyWith(
    baseHttpUrl: 'http://127.0.0.1:${server.port}',
    authToken: 'raiko-dev',
  ),
);

void main() {
  test('[SP04-C07] the app shows each error in plain words', () {
    final cases = <Object, String>{
      const RaikoHttpException(401, serverMessage: 'Unauthorized'): notSignedIn,
      const RaikoHttpException(429, retryAfter: Duration(seconds: 40)):
          'Too many requests. Try again in 40 seconds.',
      const RaikoHttpException(
        500,
        serverMessage: 'relation "activity_logs" does not exist',
      ): serverFailed,
      const RaikoHttpException(503): serverFailed,
      const RaikoHttpException(
        403,
        serverMessage: 'Sign in to an account to claim a PC.',
      ): 'Sign in to an account to claim a PC.',
      const RaikoHttpException(403): "This account isn't allowed to do that.",
      const RaikoHttpException(418):
          'The server refused the request (HTTP 418).',
      const SocketException('Connection refused'): unreachableServer,
      http.ClientException('Connection closed'): unreachableServer,
      TimeoutException('no answer'): tooSlow,
      const FormatException('Unexpected character'): unreadableReply,
      const WebSocketException('not upgraded to websocket'):
          "The server didn't accept the connection. Sign in again, or check "
          'the token in Settings.',
    };
    cases.forEach((error, expected) {
      expect(plainError(error), expected, reason: '$error');
    });

    // Nothing technical leaks out of an error the app doesn't know.
    expect(
      plainError(Exception('Null check operator used on a null value')),
      'Something went wrong. Try again.',
    );

    expect(retryIn(const Duration(seconds: 1)), 'Try again in 1 second.');
    expect(retryIn(const Duration(seconds: 61)), 'Try again in 2 minutes.');
    expect(retryIn(null), 'Try again later.');
    expect(parseRetryAfter('120'), const Duration(seconds: 120));
    final now = DateTime.utc(2026, 12, 21, 12);
    expect(
      parseRetryAfter('Mon, 21 Dec 2026 12:05:00 GMT', now: now),
      const Duration(minutes: 5),
    );
    expect(parseRetryAfter('soon'), isNull);
  });

  test('[SP04-C07] a 429 from the server shows how long to wait', () async {
    final server = await serve(
      429,
      {'error': 'Too many requests. Try again in 2 minutes.'},
      headers: {'retry-after': '90'},
    );
    final client = clientFor(server);
    try {
      await client.loadOverview();
      expect(client.lastError, 'Too many requests. Try again in 2 minutes.');
    } finally {
      client.dispose();
      await server.close(force: true);
    }
  });

  test(
    "[SP04-C07] the server's own words are shown, its internals are not",
    () async {
      final refused = await serve(403, {
        'error':
            'Settings belong to an account. Sign in to an account to '
            'use them.',
      });
      final broken = await serve(500, '<html>Internal Server Error</html>');
      final refusedClient = clientFor(refused);
      final brokenClient = clientFor(broken);
      try {
        await refusedClient.loadActivity();
        expect(
          refusedClient.lastError,
          'Settings belong to an account. Sign in to an account to use them.',
        );

        await brokenClient.loadAgents();
        expect(brokenClient.lastError, serverFailed);
      } finally {
        refusedClient.dispose();
        brokenClient.dispose();
        await refused.close(force: true);
        await broken.close(force: true);
      }

      // Nothing listening at all.
      final nowhere = await serve(200, {});
      final port = nowhere.port;
      await nowhere.close(force: true);
      final offline = RaikoWsClient(
        deviceId: 'phone',
        deviceName: 'Phone',
        platform: 'android',
        kind: 'mobile',
        initialConfig: RaikoBackendConfig.defaults.copyWith(
          baseHttpUrl: 'http://127.0.0.1:$port',
        ),
      );
      try {
        await offline.loadDevices();
        expect(offline.lastError, unreachableServer);
      } finally {
        offline.dispose();
      }
    },
  );

  test('[SP04-C07] sign-in says how long to wait when limited', () async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    final auth = AuthService(
      client: MockClient(
        (_) async => http.Response(
          jsonEncode({'error': 'Too many requests. Try again in 15 minutes.'}),
          429,
          headers: {'retry-after': '840'},
        ),
      ),
    );

    await expectLater(
      auth.login('alice@raiko.local', 'password123'),
      throwsA(
        isA<AuthException>().having(
          (error) => error.message,
          'message',
          'Too many attempts. Try again in 14 minutes.',
        ),
      ),
    );
  });
}
