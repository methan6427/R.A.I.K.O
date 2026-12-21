import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import 'auth_form.dart';
import 'signup_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.auth, required this.onLoggedIn});

  final AuthService auth;
  final VoidCallback onLoggedIn;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _loading = false;
  String? _error;

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    setState(() => _error = null);
    if (!_formKey.currentState!.validate()) return;

    setState(() => _loading = true);
    try {
      await widget.auth.login(_emailCtrl.text.trim(), _passwordCtrl.text);
      if (mounted) widget.onLoggedIn();
    } on AuthException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: RaikoColors.background,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(32),
            child: Form(
              key: _formKey,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'R.A.I.K.O',
                    style: Theme.of(context).textTheme.headlineLarge?.copyWith(
                      color: RaikoColors.accentStrong,
                      letterSpacing: 4,
                      fontWeight: FontWeight.bold,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Sign in to continue',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: RaikoColors.textMuted,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 40),
                  AuthField(
                    controller: _emailCtrl,
                    label: 'Email',
                    validator: AuthValidators.email,
                  ),
                  const SizedBox(height: 16),
                  AuthField(
                    controller: _passwordCtrl,
                    label: 'Password',
                    obscure: true,
                    validator: AuthValidators.requiredPassword,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _login(),
                  ),
                  const SizedBox(height: 24),
                  if (_error != null) AuthError(_error!),
                  AuthSubmitButton(
                    label: 'Sign In',
                    loading: _loading,
                    onPressed: _login,
                  ),
                  const SizedBox(height: 16),
                  TextButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => SignupScreen(
                          auth: widget.auth,
                          onSignedUp: () => Navigator.of(context).pop(),
                        ),
                      ),
                    ),
                    child: const Text(
                      "Don't have an account? Sign up",
                      style: TextStyle(color: RaikoColors.textMuted),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
