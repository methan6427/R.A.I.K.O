import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:raiko_client/raiko_client.dart';

import 'features/voice/voice_button.dart';

/// RAIKO on a phone: the shared app, plus the camera and the voice.
class RaikoMobileApp extends StatelessWidget {
  const RaikoMobileApp({
    super.key,
    required this.identity,
    required this.settings,
    this.autoStartBackend = true,
  });

  final RaikoIdentity identity;
  final RaikoSettingsStore settings;
  final bool autoStartBackend;

  @override
  Widget build(BuildContext context) {
    return RaikoApp(
      identity: identity,
      settings: settings,
      autoStartBackend: autoStartBackend,
      scannerBuilder: _cameraScanner,
      voiceButton: (client) => VoiceButton(client: client, settings: settings),
      settingTiles: [VoiceSettingTile(settings: settings)],
    );
  }
}

Widget _cameraScanner(BuildContext context, ValueChanged<String> onScanned) {
  return MobileScanner(
    onDetect: (capture) {
      final value = capture.barcodes.firstOrNull?.rawValue;
      if (value != null) onScanned(value);
    },
  );
}
