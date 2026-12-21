import 'package:flutter/material.dart';
import 'package:raiko_client/raiko_client.dart';

/// RAIKO on a computer: the shared app. A PC's code is typed, not scanned.
class RaikoDesktopApp extends StatelessWidget {
  const RaikoDesktopApp({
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
    );
  }
}
