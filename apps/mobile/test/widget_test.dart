import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:raiko_client/raiko_client.dart';
import 'package:raiko_mobile/src/app.dart';
import 'package:raiko_ui/raiko_ui.dart';

void main() {
  Future<void> open(WidgetTester tester) async {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    FlutterSecureStorage.setMockInitialValues({
      StorageService.jwtKey: 'signed-in',
    });
    await tester.pumpWidget(
      RaikoMobileApp(
        identity: RaikoIdentity.fallback,
        settings: RaikoSettingsStore.inMemory(),
        autoStartBackend: false,
      ),
    );
    await tester.pump();
    await tester.pump();
  }

  testWidgets('the phone app has the voice button and its setting', (
    tester,
  ) async {
    await open(tester);
    expect(find.text('Control your PCs from here.'), findsOneWidget);
    expect(find.byType(RaikoVoiceOrb), findsOneWidget);

    await tester.tap(find.text('Settings'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Ask before every voice command'), findsOneWidget);
  });

  testWidgets('[SP04-C11] opening the app does not ask for the microphone', (
    tester,
  ) async {
    final speechCalls = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      const MethodChannel('plugin.csdcorp.com/speech_to_text'),
      (call) async {
        speechCalls.add(call.method);
        return true;
      },
    );
    await open(tester);
    await tester.pump(const Duration(seconds: 1));
    expect(speechCalls, isEmpty);
    expect(find.text('Error'), findsNothing);
  });
}
