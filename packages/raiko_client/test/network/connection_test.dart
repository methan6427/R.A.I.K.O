import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:raiko_client/src/core/config/raiko_backend_config.dart';
import 'package:raiko_client/src/core/network/raiko_ws_client.dart';
import 'package:raiko_client/src/core/settings/raiko_settings_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Refuses the first sockets with [refusals], then lets them in.
class FakeServer {
  FakeServer._(this._http, this.refusals);

  static Future<FakeServer> start({List<int> refusals = const []}) async {
    final http = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final server = FakeServer._(http, [...refusals]);
    http.listen(server._answer);
    return server;
  }

  final HttpServer _http;
  final List<int> refusals;
  final List<Uri> uris = [];
  final List<String?> signIns = [];
  final List<Map<String, dynamic>> messages = [];

  String get url => 'http://127.0.0.1:${_http.port}';

  Future<void> _answer(HttpRequest request) async {
    uris.add(request.uri);
    signIns.add(request.headers.value('authorization'));
    if (refusals.isNotEmpty) {
      request.response.statusCode = refusals.removeAt(0);
      await request.response.close();
      return;
    }
    final socket = await WebSocketTransformer.upgrade(request);
    socket.listen((raw) {
      final message = jsonDecode(raw as String) as Map<String, dynamic>;
      messages.add(message);
      if (message['type'] == 'device.register') {
        socket.add(
          jsonEncode({
            'type': 'ack',
            'payload': {'message': 'Registered.'},
          }),
        );
      }
    });
  }

  Future<void> stop() => _http.close(force: true);
}

RaikoWsClient clientOf(FakeServer server, Future<String?> Function() session) =>
    RaikoWsClient(
      deviceId: 'phone',
      deviceName: 'Phone',
      platform: 'android',
      kind: 'mobile',
      server: RaikoBackendConfig.tryParse(server.url)!,
      readSession: session,
    );

Future<void> until(bool Function() done) async {
  final watch = Stopwatch()..start();
  while (!done()) {
    if (watch.elapsed > const Duration(seconds: 10)) fail('Took too long.');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

void main() {
  test('[SP04-C11] a server address is http or https, and https when it is '
      'on the internet', () {
    String? url(String text) => RaikoBackendConfig.tryParse(text)?.serverUrl;

    expect(url('http://192.168.1.121:8080'), 'http://192.168.1.121:8080');
    expect(url('http://raiko.example.com'), 'https://raiko.example.com');
    expect(url('ftp://raiko.example.com'), isNull);
    expect(url('hello'), isNull);
    expect(url(''), isNull);
    expect(
      RaikoBackendConfig.tryParse('https://raiko.example.com')!.websocketUrl,
      'wss://raiko.example.com/ws',
    );
  });

  test('[SP04-C11] the addresses and token typed into older versions are '
      'removed', () async {
    SharedPreferences.setMockInitialValues({
      'raiko.backend.base_http_url': 'http://old:8080',
      'raiko.backend.websocket_url': 'ws://old:8080/ws',
      'raiko.backend.auth_token': 'shared-token',
      'raiko.identity.device_name': 'My phone',
    });
    final prefs = await SharedPreferences.getInstance();
    final settings = RaikoSettingsStore.wrap(prefs);

    await settings.removeOldSettings();

    expect(prefs.getKeys(), {'raiko.identity.device_name'});
    expect(settings.server.serverUrl, RaikoBackendConfig.defaults.serverUrl);
  });

  test('[SP04-C11] the phone connects with its own sign-in, sent as a header, '
      'and names the PC in each command', () async {
    final server = await FakeServer.start();
    var session = 'first-jwt';
    final client = clientOf(server, () async => session);
    try {
      await client.connect();
      expect(client.isConnected, isTrue);
      expect(server.uris.single.toString(), '/ws');

      expect(client.sendCommand('lock', agentId: 'pc-desk'), isTrue);
      await until(() => server.messages.length == 2);
      expect(
        (server.messages.last['payload'] as Map)['targetAgentId'],
        'pc-desk',
      );

      session = 'renewed-jwt';
      await client.reconnect();
      expect(server.signIns, ['Bearer first-jwt', 'Bearer renewed-jwt']);
    } finally {
      client.dispose();
      await server.stop();
    }
  });

  test('[SP04-C11] a failed connection is tried again, a refused sign-in is '
      'not', () async {
    final busy = await FakeServer.start(refusals: [503]);
    final ended = await FakeServer.start(refusals: [401]);
    final waiting = clientOf(busy, () async => 'jwt');
    final signedOut = clientOf(ended, () async => 'old-jwt');
    try {
      await waiting.connect();
      expect(waiting.isConnected, isFalse);
      expect(waiting.sessionEnded, isFalse);
      expect(waiting.sendCommand('lock', agentId: 'pc'), isFalse);

      await signedOut.connect();
      expect(signedOut.sessionEnded, isTrue);

      await until(() => waiting.isConnected);
      expect(ended.uris, hasLength(1));
    } finally {
      waiting.dispose();
      signedOut.dispose();
      await busy.stop();
      await ended.stop();
    }
  });
}
