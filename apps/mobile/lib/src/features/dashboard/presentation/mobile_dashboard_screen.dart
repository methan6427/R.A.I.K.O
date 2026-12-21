import 'dart:async';

import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../../core/auth/auth_service.dart';
import '../../../core/identity/raiko_identity.dart';
import '../../../core/network/command_words.dart';
import '../../../core/network/plain_errors.dart';
import '../../../core/network/raiko_backend_models.dart';
import '../../../core/network/raiko_ws_client.dart';
import '../../../core/settings/raiko_settings_store.dart';
import '../../../core/voice/raiko_voice_engine.dart';
import '../../../core/voice/voice_models.dart';
import '../../auth/auth_gate.dart';
import '../../devices/device_claim_screen.dart';
import '../../voice/voice_relay_modal.dart';
import 'activity_tab.dart';
import 'helpers.dart';
import 'home_tab.dart';
import 'pcs_tab.dart';
import 'settings_tab.dart';

class MobileDashboardScreen extends StatefulWidget {
  const MobileDashboardScreen({
    super.key,
    required this.identity,
    required this.settings,
    this.autoStartBackend = true,
    this.onSignOut,
    this.auth,
    @visibleForTesting this.client,
  });

  final RaikoIdentity identity;
  final RaikoSettingsStore settings;
  final bool autoStartBackend;
  final SignOut? onSignOut;

  /// The signed-in session: it opens the connection, and it is the account a
  /// PC is added to.
  final AuthService? auth;

  /// Used instead of a connection to the server, and disposed with the screen.
  final RaikoWsClient? client;

  @override
  State<MobileDashboardScreen> createState() => _MobileDashboardScreenState();
}

class _MobileDashboardScreenState extends State<MobileDashboardScreen>
    with WidgetsBindingObserver {
  late final RaikoWsClient client;
  late final RaikoVoiceEngine voiceEngine;
  int currentIndex = 0;
  String? _email;
  String? _lastShownError;
  DateTime? _lastShownResultAt;
  bool _toldSessionEnded = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    client =
        widget.client ??
        RaikoWsClient(
          deviceId: widget.identity.deviceId,
          deviceName: widget.identity.deviceName,
          platform: widget.identity.platform,
          kind: 'mobile',
          server: widget.settings.server,
          readSession: () async => widget.auth?.getJWT(),
        );
    client.addListener(_onChanged);

    voiceEngine = RaikoVoiceEngine(
      client: client,
      settings: widget.settings,
      confirm: (question, detail) async =>
          mounted &&
          await askFirst(
            context,
            question: question,
            detail: detail,
            action: 'Yes',
          ),
    );
    unawaited(_initializeVoiceEngine());
    unawaited(_loadEmail());
    if (widget.autoStartBackend) {
      unawaited(client.start());
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Don't make someone who just opened the app wait for the next try.
    if (state == AppLifecycleState.resumed &&
        widget.autoStartBackend &&
        !client.isConnected &&
        !client.sessionEnded) {
      unawaited(client.reconnect());
    }
  }

  Future<void> _loadEmail() async {
    final email = (await widget.auth?.getUserInfo())?['email'];
    if (mounted && email is String) setState(() => _email = email);
  }

  Future<void> _command(RaikoAgentInfo pc, String action) async {
    if (closesEverything(action)) {
      final agreed = await askFirst(
        context,
        question: '${commandName(action)} ${pc.name}?',
        detail: unsavedWorkWarning,
        action: commandName(action),
      );
      if (!agreed || !mounted) return;
    }
    if (!client.sendCommand(action, agentId: pc.id)) {
      _showProblem(unreachableServer);
    }
  }

  Future<void> _removePc(AuthService auth, RaikoAgentInfo pc) async {
    final agreed = await askFirst(
      context,
      question: 'Remove ${pc.name}?',
      detail:
          "You won't be able to control it until you add it again with a "
          'new code.',
      action: 'Remove',
    );
    if (!agreed) return;
    try {
      await auth.removePc(pc.id);
      await client.loadOverview();
    } on AuthException catch (error) {
      if (mounted) _showProblem(error.message);
    }
  }

  Future<void> _addPc(AuthService auth) async {
    final added = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(builder: (_) => DeviceClaimScreen(auth: auth)),
    );
    if (added == true && client.isConnected) {
      // The backend pushes the new list too; this covers a missed push.
      await client.loadOverview();
    }
  }

  Future<void> _initializeVoiceEngine() async {
    final porcupineKey = widget.settings.porcupineAccessKey;

    try {
      await voiceEngine.initialize(porcupineAccessKey: porcupineKey);
      if (mounted) {
        voiceEngine.addListener(_onVoiceEngineChanged);
        setState(() {});
      }
    } catch (e) {
      if (mounted) {
        voiceEngine.addListener(_onVoiceEngineChanged);
      }
    }
  }

  void _onVoiceEngineChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    voiceEngine.removeListener(_onVoiceEngineChanged);
    voiceEngine.dispose();
    client.removeListener(_onChanged);
    client.dispose();
    super.dispose();
  }

  void _onChanged() {
    if (!mounted) return;
    if (client.sessionEnded && !_toldSessionEnded) {
      _toldSessionEnded = true;
      widget.onSignOut?.call(ended: true);
      return;
    }
    setState(() {});
    _maybeShowSnackbars();
  }

  void _maybeShowSnackbars() {
    // While disconnected, Home shows the problem for as long as it lasts.
    final problem = client.isConnected ? client.lastError : null;
    if (problem != null && problem != _lastShownError) {
      _showProblem(problem);
    }
    _lastShownError = problem;

    final result = client.lastCommandResult;
    if (result == null || result.receivedAt == _lastShownResultAt) return;
    _lastShownResultAt = result.receivedAt;
    final pc =
        client.agents
            .where((agent) => agent.id == result.agentId)
            .firstOrNull
            ?.name ??
        'the PC';
    if (result.status == 'success') {
      _showSnack(
        commandSucceeded(result.action, pc),
        color: RaikoColors.success,
        icon: Icons.check_circle_outline_rounded,
      );
    } else {
      _showProblem(commandFailed(result.action, pc, result.output));
    }
  }

  void _showProblem(String message) => _showSnack(
    message,
    color: RaikoColors.danger,
    icon: Icons.error_outline_rounded,
  );

  void _showSnack(
    String message, {
    required Color color,
    required IconData icon,
  }) {
    final messenger = ScaffoldMessenger.maybeOf(context);
    if (messenger == null) {
      return;
    }
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        duration: const Duration(seconds: 4),
        behavior: SnackBarBehavior.floating,
        backgroundColor: color.withValues(alpha: 0.94),
        margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        content: Row(
          children: [
            Icon(icon, color: Colors.white, size: 18),
            const SizedBox(width: 10),
            Expanded(
              child: Text(message, style: const TextStyle(color: Colors.white)),
            ),
          ],
        ),
      ),
    );
  }

  void _renamePhone(String name) {
    client.updateDeviceName(name);
    unawaited(widget.settings.saveDeviceName(name));
  }

  void _showVoiceConsole() {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (BuildContext context) {
        return VoiceRelayModal(voiceEngine: voiceEngine, client: client);
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = widget.auth;
    final addPc = auth == null ? null : () => unawaited(_addPc(auth));
    final pages = <Widget>[
      HomeTab(
        client: client,
        onCommand: (pc, action) => unawaited(_command(pc, action)),
        onRetry: () => unawaited(client.reconnect()),
        onAddPc: addPc,
      ),
      PcsTab(
        client: client,
        onOpen: (pc) {
          client.updateSelectedAgent(pc.id);
          setState(() => currentIndex = 0);
        },
        onAddPc: addPc,
        onRemove: auth == null ? null : (pc) => unawaited(_removePc(auth, pc)),
      ),
      ActivityTab(client: client),
      SettingsTab(
        settings: widget.settings,
        phoneName: client.deviceName,
        onRenamePhone: _renamePhone,
        email: _email,
        onSignOut: widget.onSignOut,
      ),
    ];

    return RaikoScaffold(
      body: AnimatedSwitcher(
        duration: const Duration(milliseconds: 250),
        switchInCurve: Curves.easeOut,
        switchOutCurve: Curves.easeIn,
        transitionBuilder: (Widget child, Animation<double> animation) {
          return FadeTransition(
            opacity: animation,
            child: SlideTransition(
              position: Tween<Offset>(
                begin: const Offset(0, 0.03),
                end: Offset.zero,
              ).animate(animation),
              child: child,
            ),
          );
        },
        child: KeyedSubtree(
          key: ValueKey<int>(currentIndex),
          child: pages[currentIndex],
        ),
      ),
      floatingActionButtonLocation: FloatingActionButtonLocation.centerDocked,
      floatingActionButton: SizedBox(
        width: 72,
        height: 72,
        child: RaikoVoiceOrb(
          label: 'AI',
          size: 72,
          isActive: client.isConnected && voiceEngine.isInitialized,
          // What went wrong is said in the voice window, not on the button.
          voiceState: voiceEngine.state == RaikoVoiceState.error
              ? RaikoVoiceState.idle
              : voiceEngine.state,
          tooltip: 'Tell your PC what to do',
          onPressed: (client.isConnected && voiceEngine.isInitialized)
              ? _showVoiceConsole
              : null,
        ),
      ),
      bottomNavigationBar: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(22),
            child: NavigationBarTheme(
              data: NavigationBarThemeData(
                backgroundColor: RaikoColors.backgroundDeep.withValues(
                  alpha: 0.85,
                ),
                surfaceTintColor: Colors.transparent,
                indicatorColor: RaikoColors.accentStrong.withValues(
                  alpha: 0.12,
                ),
                iconTheme: WidgetStateProperty.resolveWith<IconThemeData?>(
                  (Set<WidgetState> states) => IconThemeData(
                    color: states.contains(WidgetState.selected)
                        ? RaikoColors.accentStrong
                        : RaikoColors.textMuted,
                    size: 22,
                  ),
                ),
                labelTextStyle: WidgetStateProperty.resolveWith<TextStyle?>(
                  (Set<WidgetState> states) =>
                      Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: states.contains(WidgetState.selected)
                            ? RaikoColors.textPrimary
                            : RaikoColors.textMuted,
                        fontWeight: states.contains(WidgetState.selected)
                            ? FontWeight.w600
                            : FontWeight.w400,
                      ),
                ),
              ),
              child: NavigationBar(
                height: 64,
                selectedIndex: currentIndex,
                onDestinationSelected: (int index) {
                  setState(() {
                    currentIndex = index;
                  });
                },
                destinations: const <NavigationDestination>[
                  NavigationDestination(
                    icon: Icon(Icons.home_outlined),
                    selectedIcon: Icon(Icons.home_rounded),
                    label: 'Home',
                  ),
                  NavigationDestination(
                    icon: Icon(Icons.computer_outlined),
                    selectedIcon: Icon(Icons.computer_rounded),
                    label: 'PCs',
                  ),
                  NavigationDestination(
                    icon: Icon(Icons.timeline_outlined),
                    selectedIcon: Icon(Icons.timeline_rounded),
                    label: 'Activity',
                  ),
                  NavigationDestination(
                    icon: Icon(Icons.settings_outlined),
                    selectedIcon: Icon(Icons.settings_rounded),
                    label: 'Settings',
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
