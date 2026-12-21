import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import '../../core/network/plain_errors.dart';
import '../../core/settings/raiko_settings_store.dart';
import 'login_screen.dart';

/// Forgets the session. `ended`: the server ended it, so say why the person
/// is back on the sign-in screen.
typedef SignOut = void Function({bool ended});

/// Opens on sign-in unless a session is stored; signing out returns here.
class AuthGate extends StatefulWidget {
  const AuthGate({
    super.key,
    required this.auth,
    required this.signedIn,
    this.settings,
  });

  final AuthService auth;
  final RaikoSettingsStore? settings;

  /// The app for a signed-in user.
  final Widget Function(BuildContext context, SignOut signOut) signedIn;

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> with WidgetsBindingObserver {
  static const _refreshEvery = Duration(days: 1);

  bool? _signedIn;
  String? _notice;
  DateTime? _refreshedAt;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _checkSession();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // The app can stay in memory for weeks without starting again.
    final last = _refreshedAt;
    if (state == AppLifecycleState.resumed &&
        _signedIn == true &&
        (last == null || DateTime.now().difference(last) > _refreshEvery)) {
      unawaited(_refresh());
    }
  }

  Future<void> _checkSession() async {
    final signedIn = await widget.auth.isLoggedIn();
    if (!mounted) return;
    setState(() => _signedIn = signedIn);
    // The app opens at once; renewing the session doesn't hold it up.
    if (signedIn) await _refresh();
  }

  Future<void> _refresh() async {
    _refreshedAt = DateTime.now();
    final alive = await widget.auth.refreshSession();
    if (!alive && mounted && _signedIn == true) await _signOut(ended: true);
  }

  Future<void> _signOut({bool ended = false}) async {
    await widget.auth.logout();
    if (!mounted) return;
    setState(() {
      _signedIn = false;
      _notice = ended ? notSignedIn : null;
    });
  }

  @override
  Widget build(BuildContext context) {
    switch (_signedIn) {
      case null:
        return const Scaffold(
          backgroundColor: RaikoColors.background,
          body: Center(child: CircularProgressIndicator()),
        );
      case false:
        return LoginScreen(
          auth: widget.auth,
          settings: widget.settings,
          notice: _notice,
          onLoggedIn: () => setState(() {
            _signedIn = true;
            _notice = null;
            _refreshedAt = DateTime.now();
          }),
        );
      case true:
        return widget.signedIn(
          context,
          ({bool ended = false}) => unawaited(_signOut(ended: ended)),
        );
    }
  }
}
