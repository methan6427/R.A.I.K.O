import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../../core/network/command_words.dart';
import '../../../core/network/raiko_backend_models.dart';
import '../../../core/network/raiko_ws_client.dart';
import 'helpers.dart';

/// One PC at a time, with a big button for each thing it can do.
class HomeTab extends StatelessWidget {
  const HomeTab({
    super.key,
    required this.client,
    required this.onCommand,
    required this.onRetry,
    this.canScan = false,
    this.onAddPc,
  });

  final RaikoWsClient client;
  final void Function(RaikoAgentInfo pc, String action) onCommand;
  final VoidCallback onRetry;
  final bool canScan;
  final VoidCallback? onAddPc;

  @override
  Widget build(BuildContext context) {
    final pc = client.selectedAgent;

    return ListView(
      physics: const BouncingScrollPhysics(),
      children: [
        const RaikoHeader(
          title: 'R.A.I.K.O',
          subtitle: 'Control your PCs from here.',
        ),
        const SizedBox(height: 20),
        if (!client.isConnected) ...[
          _ConnectionNotice(client: client, onRetry: onRetry),
          const SizedBox(height: 16),
        ],
        if (pc != null) ...[
          if (client.agents.length > 1) ...[
            _PcChooser(client: client),
            const SizedBox(height: 16),
          ],
          _PcControls(client: client, pc: pc, onCommand: onCommand),
        ] else if (client.hasLoadedPcs)
          AddFirstPcCard(canScan: canScan, onAddPc: onAddPc),
        const SizedBox(height: 100),
      ],
    );
  }
}

class _ConnectionNotice extends StatelessWidget {
  const _ConnectionNotice({required this.client, required this.onRetry});

  final RaikoWsClient client;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final problem = client.lastError;
    return RaikoCard(
      child: Row(
        children: [
          if (client.isConnecting || problem == null)
            const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          else
            const Icon(Icons.cloud_off_rounded, color: RaikoColors.warning),
          const SizedBox(width: 14),
          Expanded(child: Text(problem ?? 'Connecting...')),
          if (problem != null && !client.isConnecting)
            TextButton(onPressed: onRetry, child: const Text('Try again')),
        ],
      ),
    );
  }
}

class _PcChooser extends StatelessWidget {
  const _PcChooser({required this.client});

  final RaikoWsClient client;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final pc in client.agents)
          ChoiceChip(
            label: Text(pc.name),
            selected: pc.id == client.selectedAgentId,
            showCheckmark: false,
            avatar: Icon(
              Icons.circle,
              size: 10,
              color: pc.isOn ? RaikoColors.success : RaikoColors.textMuted,
            ),
            onSelected: (_) => client.updateSelectedAgent(pc.id),
          ),
      ],
    );
  }
}

class _PcControls extends StatelessWidget {
  const _PcControls({
    required this.client,
    required this.pc,
    required this.onCommand,
  });

  final RaikoWsClient client;
  final RaikoAgentInfo pc;
  final void Function(RaikoAgentInfo pc, String action) onCommand;

  static const _icons = <String, IconData>{
    'lock': Icons.lock_rounded,
    'sleep': Icons.bedtime_rounded,
    'restart': Icons.restart_alt_rounded,
    'shutdown': Icons.power_settings_new_rounded,
  };

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final ready = client.isConnected && pc.isOn;
    final last = client.commands
        .where((command) => command.targetAgentId == pc.id)
        .firstOrNull;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                pc.name,
                style: text.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(width: 12),
            RaikoStatusBadge(
              label: pc.isOn ? 'On' : 'Off',
              color: pc.isOn ? RaikoColors.success : RaikoColors.textMuted,
            ),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          pc.isOn
              ? 'Ready to control'
              : 'This PC is off, asleep or has no internet. You can control '
                    'it again when it is back.',
          style: text.bodyMedium?.copyWith(color: RaikoColors.textSecondary),
        ),
        const SizedBox(height: 18),
        LayoutBuilder(
          builder: (context, box) => GridView.count(
            crossAxisCount: box.maxWidth < 560 ? 2 : 4,
            mainAxisSpacing: 12,
            crossAxisSpacing: 12,
            childAspectRatio: 1.35,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            children: [
              for (final action in pcCommands)
                if (pc.supportedCommands.isEmpty ||
                    pc.supportedCommands.contains(action))
                  Semantics(
                    button: true,
                    enabled: ready,
                    child: RaikoCommandButton(
                      label: commandName(action),
                      icon: _icons[action]!,
                      isDanger: action == 'shutdown',
                      isDisabled: !ready,
                      onPressed: () => onCommand(pc, action),
                    ),
                  ),
            ],
          ),
        ),
        if (last != null) ...[
          const SizedBox(height: 18),
          Text(
            'Last: ${commandName(last.action)}, ${commandState(last)}, '
            '${formatTimeAgo(last.createdAt)}',
            style: text.bodySmall?.copyWith(color: RaikoColors.textMuted),
          ),
        ],
      ],
    );
  }
}

/// "done", "didn't work" or "waiting for the PC".
String commandState(RaikoCommandInfo command) => switch (command.status) {
  'success' => 'done',
  'failed' => "didn't work",
  _ => 'waiting for the PC',
};
