import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_theme/shared_theme.dart';

import '../core/auth/auth_service.dart';
import '../core/identity/raiko_identity.dart';
import '../core/network/raiko_ws_client.dart';
import '../core/settings/raiko_settings_store.dart';
import '../features/auth/auth_gate.dart';
import '../features/dashboard/presentation/dashboard_screen.dart';
import '../features/devices/device_claim_screen.dart';

/// What the app knows before anyone signs in.
Future<({RaikoIdentity identity, RaikoSettingsStore settings})>
loadRaiko() async {
  final prefs = await SharedPreferences.getInstance();
  final settings = RaikoSettingsStore.wrap(prefs);
  await settings.removeOldSettings();
  return (identity: await RaikoIdentity.resolve(prefs), settings: settings);
}

/// Sign-in, and then the person's PCs. The phone and the desktop app are both
/// this, with what only one of them has passed in.
class RaikoApp extends StatelessWidget {
  RaikoApp({
    super.key,
    required this.identity,
    required this.settings,
    this.autoStartBackend = true,
    AuthService? auth,
    this.scannerBuilder,
    this.voiceButton,
    this.settingTiles = const [],
  }) : auth = auth ?? AuthService();

  final RaikoIdentity identity;
  final RaikoSettingsStore settings;
  final bool autoStartBackend;
  final AuthService auth;

  /// Reads a PC's QR code with the camera; without one, its code is typed.
  final ScannerBuilder? scannerBuilder;

  /// A button to talk to the PCs, where the app can listen.
  final Widget Function(RaikoWsClient client)? voiceButton;

  /// Settings that only this app has.
  final List<Widget> settingTiles;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'R.A.I.K.O',
      theme: buildRaikoTheme(),
      home: AuthGate(
        auth: auth,
        settings: settings,
        signedIn: (context, signOut) => DashboardScreen(
          identity: identity,
          settings: settings,
          autoStartBackend: autoStartBackend,
          onSignOut: signOut,
          auth: auth,
          scannerBuilder: scannerBuilder,
          voiceButton: voiceButton,
          settingTiles: settingTiles,
        ),
      ),
    );
  }
}
