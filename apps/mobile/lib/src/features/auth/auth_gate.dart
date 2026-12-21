import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import 'login_screen.dart';

/// Opens on sign-in unless a session is stored; signing out returns here.
class AuthGate extends StatefulWidget {
  const AuthGate({super.key, required this.auth, required this.signedIn});

  final AuthService auth;

  /// The app for a signed-in user. Call `signOut` to forget the session.
  final Widget Function(BuildContext context, VoidCallback signOut) signedIn;

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  bool? _signedIn;

  @override
  void initState() {
    super.initState();
    _checkSession();
  }

  Future<void> _checkSession() async {
    final signedIn = await widget.auth.isLoggedIn();
    if (mounted) setState(() => _signedIn = signedIn);
  }

  Future<void> _signOut() async {
    await widget.auth.logout();
    if (mounted) setState(() => _signedIn = false);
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
          onLoggedIn: () => setState(() => _signedIn = true),
        );
      case true:
        return widget.signedIn(context, () => _signOut());
    }
  }
}
