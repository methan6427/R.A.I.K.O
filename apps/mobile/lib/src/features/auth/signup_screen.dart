import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import 'auth_form.dart';

class SignupScreen extends StatefulWidget {
  const SignupScreen({super.key, required this.auth, required this.onSignedUp});

  final AuthService auth;
  final VoidCallback onSignedUp;

  @override
  State<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends State<SignupScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _confirmCtrl = TextEditingController();
  bool _loading = false;
  String? _error;

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  Future<void> _signup() async {
    setState(() => _error = null);
    if (!_formKey.currentState!.validate()) return;

    setState(() => _loading = true);
    try {
      final message = await widget.auth.signup(
        _emailCtrl.text.trim(),
        _passwordCtrl.text,
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(message),
            backgroundColor: RaikoColors.success,
          ),
        );
        widget.onSignedUp();
      }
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
      appBar: AppBar(
        backgroundColor: RaikoColors.background,
        foregroundColor: RaikoColors.textPrimary,
        title: const Text('Create Account'),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(32),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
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
                  validator: AuthValidators.newPassword,
                ),
                const SizedBox(height: 16),
                AuthField(
                  controller: _confirmCtrl,
                  label: 'Confirm Password',
                  obscure: true,
                  textInputAction: TextInputAction.done,
                  onSubmitted: (_) => _signup(),
                  validator: (value) => value == _passwordCtrl.text
                      ? null
                      : 'Passwords do not match',
                ),
                const SizedBox(height: 8),
                const Text(
                  'At least 8 characters, with an uppercase letter and a number',
                  style: TextStyle(color: RaikoColors.textMuted, fontSize: 12),
                ),
                const SizedBox(height: 24),
                if (_error != null) AuthError(_error!),
                AuthSubmitButton(
                  label: 'Create Account',
                  loading: _loading,
                  onPressed: _signup,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
