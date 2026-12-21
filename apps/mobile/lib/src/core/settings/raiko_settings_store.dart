import 'package:shared_preferences/shared_preferences.dart';

import '../config/raiko_backend_config.dart';

class RaikoSettingsStore {
  RaikoSettingsStore._(this._prefs);

  factory RaikoSettingsStore.wrap(SharedPreferences prefs) =>
      RaikoSettingsStore._(prefs);

  factory RaikoSettingsStore.inMemory() => RaikoSettingsStore._(null);

  /// Only for developers, who may run a server of their own.
  static const String _serverKey = 'raiko.developer.server_url';

  /// Older versions kept the server's addresses and a shared token here.
  static const List<String> _oldKeys = <String>[
    'raiko.backend.base_http_url',
    'raiko.backend.websocket_url',
    'raiko.backend.auth_token',
  ];
  static const String _deviceNameKey = 'raiko.identity.device_name';
  static const String _porcupineAccessKeyKey =
      'raiko.voice.porcupine_access_key';
  static const String _confirmBeforeExecuteKey =
      'raiko.voice.confirm_before_execute';
  static const String _listeningTimeoutKey =
      'raiko.voice.listening_timeout_seconds';

  final SharedPreferences? _prefs;

  /// The server to talk to: the one built into the app, unless a developer
  /// chose another on the sign-in screen.
  RaikoBackendConfig get server =>
      RaikoBackendConfig.tryParse(_prefs?.getString(_serverKey) ?? '') ??
      RaikoBackendConfig.defaults;

  /// Null goes back to the server built into the app.
  Future<void> saveServer(RaikoBackendConfig? server) async {
    if (server == null) {
      await _prefs?.remove(_serverKey);
    } else {
      await _prefs?.setString(_serverKey, server.serverUrl);
    }
  }

  Future<void> removeOldSettings() async {
    for (final key in _oldKeys) {
      await _prefs?.remove(key);
    }
  }

  String? loadDeviceName() => _prefs?.getString(_deviceNameKey);

  String? get deviceName => loadDeviceName();

  Future<void> saveDeviceName(String name) async {
    final prefs = _prefs;
    if (prefs == null) return;
    if (name.trim().isEmpty) {
      await prefs.remove(_deviceNameKey);
    } else {
      await prefs.setString(_deviceNameKey, name.trim());
    }
  }

  String? get porcupineAccessKey => _prefs?.getString(_porcupineAccessKeyKey);

  Future<void> savePorcupineAccessKey(String key) async {
    final prefs = _prefs;
    if (prefs == null) return;
    if (key.trim().isEmpty) {
      await prefs.remove(_porcupineAccessKeyKey);
    } else {
      await prefs.setString(_porcupineAccessKeyKey, key.trim());
    }
  }

  /// Restart and shutdown always ask, whatever this says.
  bool get confirmEveryVoiceCommand =>
      _prefs?.getBool(_confirmBeforeExecuteKey) ?? false;

  Future<void> saveConfirmEveryVoiceCommand(bool value) async {
    final prefs = _prefs;
    if (prefs == null) return;
    await prefs.setBool(_confirmBeforeExecuteKey, value);
  }

  int? get listeningTimeoutSeconds =>
      _prefs?.getInt(_listeningTimeoutKey) ?? 10;

  Future<void> saveListeningTimeout(int seconds) async {
    final prefs = _prefs;
    if (prefs == null) return;
    await prefs.setInt(_listeningTimeoutKey, seconds);
  }
}
