import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import '../../core/config/raiko_backend_config.dart';
import '../../core/settings/raiko_settings_store.dart';
import 'auth_form.dart';
import 'signup_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({
    super.key,
    required this.auth,
    required this.onLoggedIn,
    this.settings,
    this.notice,
  });

  final AuthService auth;
  final RaikoSettingsStore? settings;

  /// Why the person has to sign in again, when they didn't sign out.
  final String? notice;
  final VoidCallback onLoggedIn;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _loading = false;
  late String? _error = widget.notice;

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

  /// For developers who run a server of their own. Only here, before sign-in,
  /// so a session is never sent to a server that did not give it.
  Future<void> _chooseServer() async {
    final settings = widget.settings;
    if (settings == null) return;
    await showDialog<void>(
      context: context,
      builder: (_) => _ServerDialog(settings),
    );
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
                  GestureDetector(
                    onLongPress: _chooseServer,
                    child: Text(
                      'R.A.I.K.O',
                      style: Theme.of(context).textTheme.headlineLarge
                          ?.copyWith(
                            color: RaikoColors.accentStrong,
                            letterSpacing: 4,
                            fontWeight: FontWeight.bold,
                          ),
                      textAlign: TextAlign.center,
                    ),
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

class _ServerDialog extends StatefulWidget {
  const _ServerDialog(this.settings);

  final RaikoSettingsStore settings;

  @override
  State<_ServerDialog> createState() => _ServerDialogState();
}

class _ServerDialogState extends State<_ServerDialog> {
  late final _address = TextEditingController(
    text: widget.settings.server.serverUrl,
  );
  String? _error;

  @override
  void dispose() {
    _address.dispose();
    super.dispose();
  }

  Future<void> _save(RaikoBackendConfig? server) async {
    await widget.settings.saveServer(server);
    if (mounted) Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: RaikoColors.backgroundRaised,
      title: const Text('Server address (for developers)'),
      content: TextField(
        controller: _address,
        keyboardType: TextInputType.url,
        autocorrect: false,
        decoration: InputDecoration(errorText: _error),
      ),
      actions: [
        TextButton(
          onPressed: () => _save(null),
          child: const Text('Use the normal server'),
        ),
        TextButton(
          onPressed: () {
            final server = RaikoBackendConfig.tryParse(_address.text);
            if (server == null) {
              setState(() => _error = "That isn't a web address.");
            } else {
              _save(server);
            }
          },
          child: const Text('Save'),
        ),
      ],
    );
  }
}
