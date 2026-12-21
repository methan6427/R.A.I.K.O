import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../config/raiko_backend_config.dart';
import 'raiko_api_client.dart';
import 'raiko_backend_models.dart';
import 'plain_errors.dart';

class RaikoWsClient extends ChangeNotifier {
  RaikoWsClient({
    required this.deviceId,
    required this.deviceName,
    required this.platform,
    required this.kind,
    required this.server,
    required this.readSession,
  }) : _apiClient = RaikoApiClient(server: server, readSession: readSession);

  final String deviceId;
  String deviceName;
  final String platform;
  final String kind;

  final RaikoBackendConfig server;

  /// The signed-in account's token; null when signed out. Read again for
  /// every connection, because it is renewed while the app runs.
  final Future<String?> Function() readSession;

  final RaikoApiClient _apiClient;
  WebSocket? _socket;
  bool isConnecting = false;
  bool _isStarting = false;
  bool _disposed = false;
  bool _autoReconnect = true;
  int _reconnectAttempts = 0;
  Timer? _reconnectTimer;
  Completer<void>? _registrationCompleter;
  bool isConnected = false;

  /// The server no longer accepts this sign-in: only signing in again helps.
  bool sessionEnded = false;

  /// The server has said which PCs there are, so an empty list means none.
  bool hasLoadedPcs = false;
  String selectedAgentId = '';
  String? lastError;
  RaikoCommandResult? lastCommandResult;

  List<RaikoDeviceInfo> devices = const <RaikoDeviceInfo>[];
  List<RaikoAgentInfo> agents = const <RaikoAgentInfo>[];
  List<RaikoActivityInfo> activity = const <RaikoActivityInfo>[];
  List<RaikoCommandInfo> commands = const <RaikoCommandInfo>[];
  final List<String> logs = <String>[];

  RaikoAgentInfo? get selectedAgent {
    for (final RaikoAgentInfo agent in agents) {
      if (agent.id == selectedAgentId) {
        return agent;
      }
    }

    return null;
  }

  Future<void> start() async {
    if (_isStarting) {
      return;
    }

    _isStarting = true;
    _autoReconnect = true;
    try {
      await connect(force: true);
      await loadOverview();
    } finally {
      _isStarting = false;
    }
  }

  static const _connectTimeout = Duration(seconds: 15);

  Future<WebSocket> _openSocket() async {
    final session = await readSession();
    final opening = WebSocket.connect(
      server.websocketUrl,
      headers: session == null
          ? null
          : <String, dynamic>{'Authorization': 'Bearer $session'},
    );
    return opening.timeout(
      _connectTimeout,
      onTimeout: () {
        // It may still open later, when nobody is waiting for it.
        opening.then((late) => late.close(), onError: (_) {});
        throw TimeoutException('The connection did not open.');
      },
    );
  }

  Future<void> connect({bool force = false}) async {
    if (isConnecting || _disposed) {
      return;
    }

    final existingSocket = _socket;
    if (existingSocket != null && !force) {
      return;
    }

    _reconnectTimer?.cancel();
    isConnecting = true;
    notifyListeners();

    try {
      if (existingSocket != null) {
        _socket = null;
        isConnected = false;
        await existingSocket.close();
      }

      final socket = await _openSocket();
      if (_disposed || !_autoReconnect) {
        // Signed out while it was opening.
        unawaited(socket.close());
        return;
      }
      // Without this, a connection that died while the phone slept looks fine.
      socket.pingInterval = const Duration(seconds: 20);
      _socket = socket;
      isConnected = false;
      lastError = null;
      _registrationCompleter = Completer<void>();
      _log('Socket opened to ${server.websocketUrl}');

      socket.listen(
        _handleMessage,
        onDone: () {
          if (!identical(_socket, socket)) {
            return;
          }
          _completePendingRegistration(
            StateError(
              'The server closed the connection before the app was '
              'registered. Try again.',
            ),
          );
          _log('Connection closed');
          isConnected = false;
          _socket = null;
          notifyListeners();
          _scheduleReconnect();
        },
        onError: (Object error) {
          if (!identical(_socket, socket)) {
            return;
          }
          _completePendingRegistration(error);
          _log('Socket error: $error');
          lastError = plainError(error);
          isConnected = false;
          _socket = null;
          notifyListeners();
          _scheduleReconnect();
        },
      );

      _send('device.register', <String, Object?>{
        'deviceId': deviceId,
        'name': deviceName,
        'platform': platform,
        'kind': kind,
      });
      await _registrationCompleter!.future.timeout(const Duration(seconds: 5));
      if (identical(_socket, socket)) {
        isConnected = true;
        _reconnectAttempts = 0;
        _log('Connected to ${server.websocketUrl}');
      }
    } catch (error) {
      _completePendingRegistration(error);
      _log('Connection failed: $error');
      lastError = plainError(error);
      isConnected = false;
      final socket = _socket;
      _socket = null;
      unawaited(socket?.close());
      if (error is WebSocketException &&
          error.httpStatusCode == HttpStatus.unauthorized) {
        sessionEnded = true;
      } else {
        _scheduleReconnect();
      }
    } finally {
      isConnecting = false;
    }

    notifyListeners();
  }

  Future<void> reconnect() async {
    _autoReconnect = true;
    _reconnectAttempts = 0;
    await connect(force: true);
  }

  Future<void> loadOverview() async {
    try {
      final overview = await _apiClient.fetchOverview();
      _applyOverview(overview);
      _log('Overview loaded from ${server.serverUrl}');
    } catch (error) {
      _log('Overview request failed: $error');
      lastError = plainError(error);
    }

    notifyListeners();
  }

  Future<void> loadDevices() async {
    try {
      devices = await _apiClient.fetchDevices();
      _synchronizeSelectedAgent();
      _log('Loaded ${devices.length} device(s) from REST');
    } catch (error) {
      _log('Devices request failed: $error');
      lastError = plainError(error);
    }

    notifyListeners();
  }

  Future<void> loadAgents() async {
    try {
      agents = await _apiClient.fetchAgents();
      _synchronizeSelectedAgent();
      _log('Loaded ${agents.length} agent(s) from REST');
    } catch (error) {
      _log('Agents request failed: $error');
      lastError = plainError(error);
    }

    notifyListeners();
  }

  Future<void> loadActivity() async {
    try {
      activity = await _apiClient.fetchActivity();
      _log('Loaded ${activity.length} activity event(s) from REST');
    } catch (error) {
      _log('Activity request failed: $error');
      lastError = plainError(error);
    }

    notifyListeners();
  }

  Future<void> loadCommands() async {
    try {
      commands = await _apiClient.fetchCommands();
      _log('Loaded ${commands.length} command record(s) from REST');
    } catch (error) {
      _log('Commands request failed: $error');
      lastError = plainError(error);
    }

    notifyListeners();
  }

  static final Random _random = Random.secure();

  /// Unlike a clock reading, never the same for two phones.
  static String _newCommandId() {
    final hex = List<String>.generate(
      16,
      (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    return 'cmd-$hex';
  }

  /// Sends [action] to the PC [agentId]; false when not connected.
  bool sendCommand(String action, {required String agentId}) {
    if (_socket == null || !isConnected) {
      _log('Cannot send $action without a connection');
      return false;
    }

    lastError = null;
    _send('command.send', <String, Object?>{
      'commandId': _newCommandId(),
      'sourceDeviceId': deviceId,
      'targetAgentId': agentId,
      'action': action,
      'args': <String, Object?>{},
    });
    _log('Sent $action to $agentId');
    return true;
  }

  void disconnect() {
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _autoReconnect = false;
    final socket = _socket;
    _completePendingRegistration(StateError('Connection cancelled.'));
    _socket = null;
    isConnected = false;
    _reconnectAttempts = 0;
    socket?.close();
    notifyListeners();
  }

  /// Connecting may finish after the screen that owned this is gone.
  @override
  void notifyListeners() {
    if (!_disposed) {
      super.notifyListeners();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    disconnect();
    super.dispose();
  }

  void updateDeviceName(String name) {
    if (name.trim().isEmpty) return;
    deviceName = name.trim();
    notifyListeners();
  }

  void updateSelectedAgent(String agentId) {
    selectedAgentId = agentId;
    notifyListeners();
  }

  void _handleMessage(dynamic raw) {
    final json = jsonDecode(raw as String) as Map<String, dynamic>;
    final type = json['type'] as String? ?? 'unknown';
    final payload =
        (json['payload'] as Map?)?.cast<String, dynamic>() ??
        <String, dynamic>{};

    switch (type) {
      case 'device.state':
        devices = (payload['devices'] as List<dynamic>? ?? const <dynamic>[])
            .map(
              (dynamic item) => RaikoDeviceInfo.fromJson(
                (item as Map).cast<String, dynamic>(),
              ),
            )
            .toList(growable: false);
        agents = (payload['agents'] as List<dynamic>? ?? const <dynamic>[])
            .map(
              (dynamic item) => RaikoAgentInfo.fromJson(
                (item as Map).cast<String, dynamic>(),
              ),
            )
            .toList(growable: false);
        hasLoadedPcs = true;
        _synchronizeSelectedAgent();
        _log(
          'State updated: ${agents.length} agent(s), ${devices.length} client device(s)',
        );
        break;
      case 'activity.snapshot':
        activity = (payload['activity'] as List<dynamic>? ?? const <dynamic>[])
            .map(
              (dynamic item) => RaikoActivityInfo.fromJson(
                (item as Map).cast<String, dynamic>(),
              ),
            )
            .toList(growable: false);
        break;
      case 'command.snapshot':
        commands = (payload['commands'] as List<dynamic>? ?? const <dynamic>[])
            .map(
              (dynamic item) => RaikoCommandInfo.fromJson(
                (item as Map).cast<String, dynamic>(),
              ),
            )
            .toList(growable: false);
        break;
      case 'command.result':
        lastCommandResult = RaikoCommandResult(
          commandId: payload['commandId'] as String? ?? '',
          agentId: payload['agentId'] as String? ?? '',
          action: payload['action'] as String? ?? 'unknown',
          status: payload['status'] as String? ?? 'unknown',
          output: payload['output'] as String? ?? '',
          receivedAt: DateTime.now(),
        );
        _log(
          'Result: ${payload['action']} -> ${payload['status']} (${payload['output']})',
        );
        break;
      case 'ack':
        final completer = _registrationCompleter;
        if (completer != null && !completer.isCompleted) {
          completer.complete();
          _registrationCompleter = null;
        }
        _log(payload['message'] as String? ?? 'Acknowledged');
        break;
      case 'error':
        final message = payload['message'] as String?;
        if (message != null) {
          _completePendingRegistration(StateError(message));
        }
        lastError = message;
        _log('Error: ${payload['message']}');
        break;
      default:
        break;
    }

    notifyListeners();
  }

  void _send(String type, Map<String, Object?> payload) {
    final socket = _socket;
    if (socket == null) {
      return;
    }

    socket.add(jsonEncode(<String, Object?>{'type': type, 'payload': payload}));
  }

  void _applyOverview(RaikoOverviewSnapshot overview) {
    devices = overview.devices;
    agents = overview.agents;
    activity = overview.activity;
    commands = overview.commands;
    hasLoadedPcs = true;
    _synchronizeSelectedAgent();
  }

  void _synchronizeSelectedAgent() {
    if (agents.isEmpty) {
      selectedAgentId = '';
      return;
    }

    if (agents.every((RaikoAgentInfo agent) => agent.id != selectedAgentId)) {
      selectedAgentId = agents.first.id;
    }
  }

  void _completePendingRegistration(Object error) {
    final completer = _registrationCompleter;
    if (completer == null || completer.isCompleted) {
      return;
    }

    completer.completeError(error);
    _registrationCompleter = null;
  }

  void _scheduleReconnect() {
    if (_disposed || !_autoReconnect) {
      return;
    }

    final delay = _reconnectDelay(_reconnectAttempts);
    _reconnectAttempts++;
    _log('Reconnecting in ${delay.inSeconds}s (attempt $_reconnectAttempts)');

    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(delay, () {
      if (!_disposed && _autoReconnect) {
        connect(force: true);
      }
    });
  }

  static Duration _reconnectDelay(int attempt) {
    // Exponential backoff: 2s, 4s, 8s, 16s, capped at 30s
    final seconds = (2 << attempt).clamp(2, 30);
    return Duration(seconds: seconds);
  }

  void _log(String message) {
    logs.insert(0, '${DateTime.now().toIso8601String()}  $message');
    if (logs.length > 40) {
      logs.removeLast();
    }
  }
}
