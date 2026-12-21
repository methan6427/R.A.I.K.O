import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../core/auth/auth_service.dart';
import '../auth/auth_form.dart';

const _notACode =
    "That isn't a RAIKO code. Scan the QR code the PC shows, or type its 8-character code.";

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

Widget _cameraScanner(BuildContext context, ValueChanged<String> onScanned) {
  return MobileScanner(
    onDetect: (capture) {
      final value = capture.barcodes.firstOrNull?.rawValue;
      if (value != null) onScanned(value);
    },
  );
}

/// Adds a PC to the signed-in account: the PC's agent shows a one-time code
/// as a QR code; scan it, or type the code under it.
class DeviceClaimScreen extends StatefulWidget {
  const DeviceClaimScreen({
    super.key,
    required this.auth,
    this.scannerBuilder = _cameraScanner,
  });

  final AuthService auth;

  /// The camera view; tests pass one that hands over a value directly.
  final ScannerBuilder scannerBuilder;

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
    return Scaffold(
      backgroundColor: RaikoColors.background,
      appBar: AppBar(
        backgroundColor: RaikoColors.background,
        foregroundColor: RaikoColors.textPrimary,
        title: const Text('Add a PC'),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Open RAIKO on the PC. It shows a QR code. Scan it, or type '
                'the code under it. Each code works once, for 10 minutes.',
                style: TextStyle(color: RaikoColors.textMuted),
              ),
              const SizedBox(height: 24),
              if (_scanning) ...[
                SizedBox(
                  height: 280,
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: widget.scannerBuilder(context, _onScanned),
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
              ] else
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
              AuthField(
                controller: _codeCtrl,
                label: 'Or type the code',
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
