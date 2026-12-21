import 'package:flutter/material.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import '../auth/auth_form.dart';

const _notACode =
    "That isn't a RAIKO code. A PC shows one as 8 letters and numbers, like "
    'ABCD-EF23.';

/// The code in a scanned QR (raiko://claim?code=ABCD-EF23) or in typed text,
/// as ABCD-EF23; null when there is none.
String? parseClaimCode(String raw) {
  final text = raw.trim();
  var candidate = text;
  final uri = Uri.tryParse(text);
  if (uri != null && uri.scheme == 'raiko') {
    if (uri.host != 'claim') return null;
    candidate = uri.queryParameters['code'] ?? '';
  }
  final code = candidate.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
  if (code.length != 8) return null;
  return '${code.substring(0, 4)}-${code.substring(4)}';
}

typedef ScannerBuilder =
    Widget Function(BuildContext context, ValueChanged<String> onScanned);

/// Adds a PC to the signed-in account: the PC's agent shows a one-time code
/// as a QR code; scan it, or type the code under it.
class DeviceClaimScreen extends StatefulWidget {
  const DeviceClaimScreen({super.key, required this.auth, this.scannerBuilder});

  final AuthService auth;

  /// The camera view; without one, the code is typed.
  final ScannerBuilder? scannerBuilder;

  @override
  State<DeviceClaimScreen> createState() => _DeviceClaimScreenState();
}

class _DeviceClaimScreenState extends State<DeviceClaimScreen> {
  final _codeCtrl = TextEditingController();
  bool _scanning = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _codeCtrl.dispose();
    super.dispose();
  }

  void _onScanned(String raw) {
    if (_busy || !_scanning) return;
    final code = parseClaimCode(raw);
    if (code == null) {
      // Some other QR code in view: keep looking, but say why nothing happened.
      setState(() => _error = _notACode);
      return;
    }
    setState(() {
      _scanning = false;
      _codeCtrl.text = code;
    });
    _claim();
  }

  Future<void> _claim() async {
    final code = parseClaimCode(_codeCtrl.text);
    if (code == null) {
      setState(() => _error = _notACode);
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final message = await widget.auth.claimPc(code);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(message, style: const TextStyle(color: Colors.white)),
          backgroundColor: RaikoColors.success,
          behavior: SnackBarBehavior.floating,
        ),
      );
      Navigator.of(context).pop(true);
    } on AuthException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scanner = widget.scannerBuilder;
    return Scaffold(
      backgroundColor: RaikoColors.background,
      appBar: AppBar(
        backgroundColor: RaikoColors.background,
        foregroundColor: RaikoColors.textPrimary,
        title: const Text('Add a PC'),
      ),
      body: SafeArea(
        child: FormWidth(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '${scanner == null ? 'Open RAIKO on the PC you want to control. '
                          'Type the code it shows.' : 'Open RAIKO on the PC. '
                          'It shows a QR code. Scan it, or type the code '
                          'under it.'} Each code works once, for 10 minutes.',
                style: const TextStyle(color: RaikoColors.textMuted),
              ),
              const SizedBox(height: 24),
              if (scanner != null && _scanning) ...[
                SizedBox(
                  height: 280,
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: scanner(context, _onScanned),
                  ),
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: () => setState(() => _scanning = false),
                  child: const Text(
                    'Cancel scan',
                    style: TextStyle(color: RaikoColors.textMuted),
                  ),
                ),
                const SizedBox(height: 24),
              ] else if (scanner != null) ...[
                OutlinedButton.icon(
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          _scanning = true;
                          _error = null;
                        }),
                  icon: const Icon(Icons.qr_code_scanner),
                  label: const Text('Scan the QR code'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: RaikoColors.accentStrong,
                    side: const BorderSide(color: RaikoColors.accentStrong),
                    padding: const EdgeInsets.symmetric(vertical: 14),
                  ),
                ),
                const SizedBox(height: 24),
              ],
              AuthField(
                controller: _codeCtrl,
                label: scanner == null ? 'Code' : 'Or type the code',
                autofocus: scanner == null,
                validator: (_) => null,
                keyboardType: TextInputType.text,
                textInputAction: TextInputAction.done,
                onSubmitted: (_) => _claim(),
              ),
              const SizedBox(height: 24),
              if (_error != null) AuthError(_error!),
              AuthSubmitButton(
                label: 'Add PC',
                loading: _busy,
                onPressed: _claim,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
