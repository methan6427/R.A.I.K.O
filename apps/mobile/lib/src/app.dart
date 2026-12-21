import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import 'core/auth/auth_service.dart';
import 'core/config/raiko_backend_config.dart';
import 'core/identity/raiko_identity.dart';
import 'core/settings/raiko_settings_store.dart';
import 'features/auth/auth_gate.dart';
import 'features/dashboard/presentation/mobile_dashboard_screen.dart';

class RaikoMobileApp extends StatelessWidget {
  RaikoMobileApp({
    super.key,
    RaikoIdentity? identity,
    RaikoSettingsStore? settings,
    this.initialBackendConfig = RaikoBackendConfig.defaults,
    this.autoStartBackend = true,
    AuthService? auth,
  }) : identity = identity ?? RaikoIdentity.fallback,
       settings = settings ?? RaikoSettingsStore.inMemory(),
       auth = auth ?? AuthService();

  final RaikoIdentity identity;
  final RaikoSettingsStore settings;
  final RaikoBackendConfig initialBackendConfig;
  final bool autoStartBackend;
  final AuthService auth;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'R.A.I.K.O Mobile',
      theme: buildRaikoTheme(),
      home: AuthGate(
        auth: auth,
        signedIn: (context, signOut) => MobileDashboardScreen(
          identity: identity,
          settings: settings,
          initialBackendConfig: initialBackendConfig,
          autoStartBackend: autoStartBackend,
          onLogout: signOut,
          auth: auth,
        ),
      ),
    );
  }
}
