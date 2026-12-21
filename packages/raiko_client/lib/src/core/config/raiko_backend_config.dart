import 'package:flutter/foundation.dart';

/// Where the RAIKO server is. It is built into the app
/// (`--dart-define=RAIKO_SERVER_URL=https://...`), so nobody types it.
class RaikoBackendConfig {
  const RaikoBackendConfig._(this.serverUrl);

  /// The server for [address], or null when it isn't a web address. A server
  /// outside the local network is always reached over https, because the
  /// sign-in goes with every request.
  static RaikoBackendConfig? tryParse(String address) {
    final uri = Uri.tryParse(address.trim());
    if (uri == null ||
        uri.host.isEmpty ||
        (uri.scheme != 'http' && uri.scheme != 'https')) {
      return null;
    }
    final scheme = _isLocal(uri.host) ? uri.scheme : 'https';
    return RaikoBackendConfig._(
      Uri(
        scheme: scheme,
        host: uri.host,
        port: uri.hasPort ? uri.port : null,
      ).toString(),
    );
  }

  static const _builtIn = String.fromEnvironment('RAIKO_SERVER_URL');

  /// The server this build was made for; without one, a backend running on
  /// this computer, which the Android emulator calls 10.0.2.2.
  static final RaikoBackendConfig defaults =
      tryParse(_builtIn) ??
      RaikoBackendConfig._(
        defaultTargetPlatform == TargetPlatform.android
            ? 'http://10.0.2.2:8080'
            : 'http://127.0.0.1:8080',
      );

  /// Without a slash at the end.
  final String serverUrl;

  String get websocketUrl =>
      '${serverUrl.replaceFirst(RegExp('^http'), 'ws')}/ws';

  static bool _isLocal(String host) =>
      host == 'localhost' ||
      host.endsWith('.local') ||
      RegExp(
        r'^(127|10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$',
      ).hasMatch(host);
}
