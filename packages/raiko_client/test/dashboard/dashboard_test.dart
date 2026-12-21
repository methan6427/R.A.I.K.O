import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:raiko_client/src/core/auth/auth_service.dart';
import 'package:raiko_client/src/core/auth/storage_service.dart';
import 'package:raiko_client/src/core/config/raiko_backend_config.dart';
import 'package:raiko_client/src/core/identity/raiko_identity.dart';
import 'package:raiko_client/src/core/network/raiko_backend_models.dart';
import 'package:raiko_client/src/core/network/raiko_ws_client.dart';
import 'package:raiko_client/src/core/settings/raiko_settings_store.dart';
import 'package:raiko_client/src/features/dashboard/presentation/activity_tab.dart';
import 'package:raiko_client/src/features/dashboard/presentation/dashboard_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Connected, with the PCs a test gives it; remembers what is sent.
class FakeClient extends RaikoWsClient {
  FakeClient(List<RaikoAgentInfo> pcs)
    : super(
        deviceId: 'phone',
        deviceName: 'My phone',
        platform: 'android',
        kind: 'mobile',
        server: RaikoBackendConfig.defaults,
        readSession: () async => 'jwt',
      ) {
    isConnected = true;
    hasLoadedPcs = true;
    agents = pcs;
    selectedAgentId = pcs.firstOrNull?.id ?? '';
  }

  final List<String> sent = [];

  @override
  bool sendCommand(String action, {required String agentId}) {
    sent.add('$action $agentId');
    return true;
  }

  @override
  Future<void> loadOverview() async {}

  void change(void Function() update) {
    update();
    notifyListeners();
  }
}

RaikoAgentInfo pc(String id, String name, {bool on = true}) => RaikoAgentInfo(
  id: id,
  name: name,
  platform: 'windows',
  status: on ? 'online' : 'offline',
  connectedAt: '',
  lastSeenAt: DateTime.now()
      .subtract(const Duration(hours: 3))
      .toUtc()
      .toIso8601String(),
  supportedCommands: const [],
);

void main() {
  late List<http.Request> requests;
  late List<bool> signOuts;

  setUp(() {
    requests = [];
    signOuts = [];
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({
      StorageService.jwtKey: 'alice-jwt',
    });
  });

  Future<void> open(
    WidgetTester tester,
    FakeClient client, {
    Size size = const Size(400, 900),
    bool canScan = true,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final auth = AuthService(
      client: MockClient((request) async {
        requests.add(request);
        return http.Response(jsonEncode({'removed': true}), 200);
      }),
    );
    FlutterSecureStorage.setMockInitialValues({
      StorageService.jwtKey: 'alice-jwt',
      StorageService.userKey: jsonEncode({'email': 'alice@raiko.local'}),
    });
    await tester.pumpWidget(
      MaterialApp(
        home: DashboardScreen(
          identity: RaikoIdentity.fallback,
          settings: RaikoSettingsStore.inMemory(),
          autoStartBackend: false,
          auth: auth,
          client: client,
          scannerBuilder: canScan ? (_, _) => const SizedBox() : null,
          onSignOut: ({bool ended = false}) => signOuts.add(ended),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> goTo(WidgetTester tester, String tab) async {
    await tester.tap(
      find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('[SP04-C11] Settings asks for no address and no token', (
    tester,
  ) async {
    await open(tester, FakeClient([pc('desk', 'Desk PC')]));
    await goTo(tester, 'Settings');

    expect(find.text('alice@raiko.local'), findsOneWidget);
    expect(find.text('My phone'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    for (final word in ['http', 'ws://', 'URL', 'oken', 'API']) {
      expect(find.textContaining(word), findsNothing, reason: word);
    }

    await tester.tap(find.text('Sign out'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Sign out'));
    await tester.pumpAndSettle();
    expect(signOuts, [false]);
  });

  testWidgets('[SP04-C11] with no PC yet, the app shows how to add one', (
    tester,
  ) async {
    await open(tester, FakeClient([]));
    expect(find.text('Add your first PC'), findsOneWidget);

    await tester.tap(find.text('Add a PC'));
    await tester.pumpAndSettle();
    expect(find.text('Scan the QR code'), findsOneWidget);
  });

  testWidgets('[SP04-C12] in a wide window the tabs are at the side and a '
      "PC's four buttons in one row", (tester) async {
    final client = FakeClient([pc('desk', 'Desk PC')]);
    await open(tester, client, size: const Size(1280, 720), canScan: false);

    expect(find.byType(NavigationRail), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
    expect(
      tester.getTopLeft(find.text('Lock')).dy,
      tester.getTopLeft(find.text('Shut down')).dy,
    );
    await tester.tap(find.text('Lock'));
    await tester.pumpAndSettle();
    expect(client.sent, ['lock desk']);
  });

  testWidgets('[SP04-C12] without a camera, a PC is added by typing its code', (
    tester,
  ) async {
    await open(
      tester,
      FakeClient([]),
      size: const Size(1280, 720),
      canScan: false,
    );
    expect(find.textContaining('type the code'), findsOneWidget);
    expect(find.textContaining('phone'), findsNothing);

    await tester.tap(find.text('Add a PC'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Scan'), findsNothing);
    await tester.enterText(find.byType(TextFormField), 'abcd ef23');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(requests.single.url.path, '/api/claims');
    expect(jsonDecode(requests.single.body), {'code': 'ABCD-EF23'});
  });

  testWidgets('[SP04-C11] lock runs at once; restart and shut down ask first', (
    tester,
  ) async {
    final client = FakeClient([pc('desk', 'Desk PC')]);
    await open(tester, client);

    await tester.tap(find.text('Lock'));
    await tester.pumpAndSettle();
    expect(client.sent, ['lock desk']);

    await tester.tap(find.text('Shut down'));
    await tester.pumpAndSettle();
    expect(find.text('Shut down Desk PC?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(client.sent, ['lock desk']);

    await tester.tap(find.text('Restart'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Restart'));
    await tester.pumpAndSettle();
    expect(client.sent, ['lock desk', 'restart desk']);
  });

  testWidgets('[SP04-C11] a PC that is off says so and gets no commands', (
    tester,
  ) async {
    final client = FakeClient([
      pc('desk', 'Desk PC'),
      pc('tv', 'TV PC', on: false),
    ]);
    await open(tester, client);

    await tester.tap(find.widgetWithText(ChoiceChip, 'TV PC'));
    await tester.pumpAndSettle();
    expect(find.textContaining('This PC is off'), findsOneWidget);
    await tester.tap(find.text('Lock'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(client.sent, isEmpty);

    await goTo(tester, 'PCs');
    expect(find.textContaining('Off, last seen 3 h ago'), findsOneWidget);
    await tester.tap(find.text('Desk PC'));
    await tester.pumpAndSettle();
    expect(find.text('Ready to control'), findsOneWidget);
  });

  testWidgets('[SP04-C11] a PC is removed only after asking', (tester) async {
    await open(tester, FakeClient([pc('desk', 'Desk PC')]));
    await goTo(tester, 'PCs');

    await tester.tap(find.byTooltip('Remove Desk PC'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(requests, isEmpty);

    await tester.tap(find.byTooltip('Remove Desk PC'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Remove'));
    await tester.pumpAndSettle();
    expect(requests.single.method, 'DELETE');
    expect(requests.single.url.path, '/api/devices/desk');
    expect(requests.single.headers['Authorization'], 'Bearer alice-jwt');
  });

  testWidgets('[SP04-C11] results, lost connections and an ended sign-in are '
      'said in plain words', (tester) async {
    final client = FakeClient([pc('desk', 'Desk PC')]);
    await open(tester, client);

    client.change(
      () => client.lastCommandResult = RaikoCommandResult(
        commandId: 'c1',
        agentId: 'desk',
        action: 'lock',
        status: 'success',
        output: 'Lock command executed.',
        receivedAt: DateTime.now(),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Desk PC is locked.'), findsOneWidget);

    client.change(() {
      client.isConnected = false;
      client.lastError = "Can't reach the RAIKO server.";
    });
    await tester.pumpAndSettle();
    expect(find.text("Can't reach the RAIKO server."), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);

    client.change(() => client.sessionEnded = true);
    client.change(() {});
    expect(signOuts, [true]);
  });

  test('[SP04-C11] Activity shows commands and PCs, not heartbeats', () {
    final client = FakeClient([pc('desk', 'Desk PC')]);
    client.commands = [
      RaikoCommandInfo.fromJson({
        'commandId': 'c1',
        'targetAgentId': 'desk',
        'action': 'lock',
        'status': 'success',
        'createdAt': '2026-12-22T10:00:00.000Z',
      }),
    ];
    client.activity = [
      for (final (type, minute) in [
        ('heartbeat', 1),
        ('command.dispatch', 2),
        ('agent.disconnect', 3),
      ])
        RaikoActivityInfo(
          type: type,
          actorId: 'desk',
          detail: 'Desk PC',
          createdAt: '2026-12-22T10:0$minute:00.000Z',
        ),
    ];

    expect(activityEntries(client).map((entry) => entry.text), [
      'Desk PC went off',
      'Lock: Desk PC',
    ]);
    client.dispose();
  });
}
