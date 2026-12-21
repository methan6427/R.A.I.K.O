import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:raiko_mobile/src/core/auth/auth_service.dart';
import 'package:raiko_mobile/src/core/auth/storage_service.dart';
import 'package:raiko_mobile/src/core/config/raiko_backend_config.dart';
import 'package:raiko_mobile/src/core/network/raiko_ws_client.dart';
import 'package:raiko_mobile/src/features/devices/device_claim_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _qr = 'raiko://claim?code=ABCD-EF23';

/// Opens the claim screen from a button and remembers what it returned.
class _Host extends StatefulWidget {
  const _Host({required this.auth});

  final AuthService auth;

  @override
  State<_Host> createState() => _HostState();
}

class _HostState extends State<_Host> {
  bool? added;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: TextButton(
          onPressed: () async {
            final result = await Navigator.of(context).push<bool>(
              MaterialPageRoute<bool>(
                builder: (_) => DeviceClaimScreen(
                  auth: widget.auth,
                  // No camera in tests: this "camera" sees the PC's QR code when tapped.
                  scannerBuilder: (context, onScanned) => TextButton(
                    onPressed: () => onScanned(_qr),
                    child: const Text('camera'),
                  ),
                ),
              ),
            );
            setState(() => added = result);
          },
          child: Text('added: $added'),
        ),
      ),
    );
  }
}

void main() {
  late List<http.Request> requests;

  setUp(() {
    requests = [];
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({
      StorageService.jwtKey: 'alice-jwt',
    });
  });

  AuthService authReplying(int status, Map<String, Object?> body) {
    return AuthService(
      client: MockClient((request) async {
        requests.add(request);
        return http.Response(jsonEncode(body), status);
      }),
    );
  }

  Future<void> openClaimScreen(WidgetTester tester, AuthService auth) async {
    await tester.pumpWidget(MaterialApp(home: _Host(auth: auth)));
    await tester.tap(find.text('added: null'));
    await tester.pumpAndSettle();
  }

  test('[SP04-C06] the QR code or the typed code gives the claim code', () {
    expect(parseClaimCode(_qr), 'ABCD-EF23');
    expect(parseClaimCode(' abcd ef23 '), 'ABCD-EF23');
    expect(parseClaimCode('ABCDEF23'), 'ABCD-EF23');
    expect(parseClaimCode('raiko://pair?code=ABCD-EF23'), isNull);
    expect(parseClaimCode('https://example.com/ABCD-EF23'), isNull);
    expect(parseClaimCode('ABC-123'), isNull);
  });

  testWidgets('[SP04-C06] scanning the PC adds it to the account', (
    tester,
  ) async {
    final auth = authReplying(200, {
      'agent': {'id': 'pc-desk', 'name': 'Desk PC'},
      'message': 'Desk PC is now on your account.',
    });
    await openClaimScreen(tester, auth);

    await tester.tap(find.text('Scan the QR code'));
    await tester.pump();
    await tester.tap(find.text('camera'));
    await tester.pumpAndSettle();

    expect(requests, hasLength(1));
    expect(requests.single.url.path, '/api/claims');
    expect(requests.single.headers['Authorization'], 'Bearer alice-jwt');
    expect(jsonDecode(requests.single.body), {'code': 'ABCD-EF23'});
    expect(find.text('Desk PC is now on your account.'), findsOneWidget);
    expect(find.text('added: true'), findsOneWidget);
  });

  testWidgets(
    "[SP04-C06] a used or expired code shows the server's reason and stays",
    (tester) async {
      final auth = authReplying(410, {
        'message': 'That code has expired. Show a new one on the PC.',
      });
      await openClaimScreen(tester, auth);

      // Not a code at all: said so, and the server is not asked.
      await tester.enterText(find.byType(TextFormField), 'hello');
      await tester.tap(find.text('Add PC'));
      await tester.pump();
      expect(find.textContaining("That isn't a RAIKO code"), findsOneWidget);
      expect(requests, isEmpty);

      await tester.enterText(find.byType(TextFormField), 'abcd-ef23');
      await tester.tap(find.text('Add PC'));
      await tester.pumpAndSettle();

      expect(
        find.text('That code has expired. Show a new one on the PC.'),
        findsOneWidget,
      );
      expect(find.text('Add a PC'), findsOneWidget);
      expect(jsonDecode(requests.single.body), {'code': 'ABCD-EF23'});
    },
  );

  test('[SP04-C06] the phone connects as its account unless Settings has a '
      'shared token', () {
    RaikoWsClient clientWith(String sharedToken) => RaikoWsClient(
      deviceId: 'phone',
      deviceName: 'Phone',
      platform: 'android',
      kind: 'mobile',
      initialConfig: RaikoBackendConfig.defaults.copyWith(
        authToken: sharedToken,
      ),
    );

    final account = clientWith('')..useSessionToken('alice-jwt');
    expect(account.connectionToken, 'alice-jwt');

    final operator = clientWith('raiko-dev')..useSessionToken('alice-jwt');
    expect(operator.connectionToken, 'raiko-dev');

    account.useSessionToken(null);
    expect(account.connectionToken, '');
  });
}
