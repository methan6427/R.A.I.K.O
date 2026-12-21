import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:raiko_client/raiko_client.dart';
import 'package:raiko_desktop/src/app.dart';
import 'package:raiko_desktop/src/old_settings.dart';

/// Not `pumpAndSettle`: with no server, "Connecting..." keeps turning.
Future<void> settle(WidgetTester tester) async {
  await tester.pump();
  await tester.pump();
  await tester.pump(const Duration(seconds: 1));
}

void main() {
  Future<void> open(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      RaikoDesktopApp(
        identity: RaikoIdentity.fallback,
        settings: RaikoSettingsStore.inMemory(),
        autoStartBackend: false,
      ),
    );
    await settle(tester);
  }

  testWidgets('[SP04-C12] signed out, the desktop app shows the sign-in form '
      'and asks for nothing else', (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    await open(tester);

    expect(find.text('Sign in to continue'), findsOneWidget);
    expect(find.byType(TextFormField), findsNWidgets(2));
    expect(tester.getSize(find.byType(TextFormField).first).width, 420);
  });

  testWidgets('[SP04-C12] a stored sign-in skips the form, and signing out '
      'clears it', (tester) async {
    FlutterSecureStorage.setMockInitialValues({
      StorageService.jwtKey: 'alice-jwt',
    });
    await open(tester);
    expect(find.text('Sign in to continue'), findsNothing);

    await tester.tap(find.text('Settings'));
    await settle(tester);
    // Voice is the phone's.
    expect(find.textContaining('voice'), findsNothing);
    await tester.tap(find.text('Sign out'));
    await settle(tester);
    await tester.tap(find.widgetWithText(TextButton, 'Sign out'));
    await settle(tester);

    expect(find.text('Sign in to continue'), findsOneWidget);
    expect(
      await const FlutterSecureStorage().read(key: StorageService.jwtKey),
      isNull,
    );
  });

  test('[SP04-C12] the shared token an older version stored is deleted', () {
    final appData = Directory.systemTemp.createTempSync('raiko-appdata');
    addTearDown(() => appData.deleteSync(recursive: true));
    final folder = Directory('${appData.path}/RAIKO Desktop')..createSync();
    File('${folder.path}/settings.json').writeAsStringSync('{"authToken":"x"}');

    removeOldSettings(appData.path);
    expect(folder.existsSync(), isFalse);
    // And does nothing the next time.
    removeOldSettings(appData.path);
    removeOldSettings(null);
  });
}
