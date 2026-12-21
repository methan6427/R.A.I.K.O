import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import 'core/auth/auth_service.dart';
import 'core/identity/raiko_identity.dart';
import 'core/settings/raiko_settings_store.dart';
import 'features/auth/auth_gate.dart';
import 'features/dashboard/presentation/mobile_dashboard_screen.dart';

class RaikoMobileApp extends StatelessWidget {
  RaikoMobileApp({
    super.key,
    RaikoIdentity? identity,
    RaikoSettingsStore? settings,
    this.autoStartBackend = true,
    AuthService? auth,
  }) : identity = identity ?? RaikoIdentity.fallback,
       settings = settings ?? RaikoSettingsStore.inMemory(),
       auth = auth ?? AuthService();

  final RaikoIdentity identity;
  final RaikoSettingsStore settings;
  final bool autoStartBackend;
  final AuthService auth;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'R.A.I.K.O',
      theme: buildRaikoTheme(),
      home: AuthGate(
        auth: auth,
        settings: settings,
        signedIn: (context, signOut) => MobileDashboardScreen(
          identity: identity,
          settings: settings,
          autoStartBackend: autoStartBackend,
          onSignOut: signOut,
          auth: auth,
        ),
      ),
    );
  }
}
