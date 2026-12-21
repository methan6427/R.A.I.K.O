import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../../core/network/command_words.dart';
import '../../../core/network/raiko_ws_client.dart';
import 'helpers.dart';

/// What happened to the PCs, newest first. The server also records heartbeats
/// and phones coming and going; those say nothing to the person here.
class ActivityTab extends StatelessWidget {
  const ActivityTab({super.key, required this.client});

  final RaikoWsClient client;

  @override
  Widget build(BuildContext context) {
    final entries = activityEntries(client);
    return ListView(
      physics: const BouncingScrollPhysics(),
      children: [
        const RaikoHeader(
          title: 'Activity',
          subtitle: 'What your PCs did recently.',
        ),
        const SizedBox(height: 20),
        if (entries.isEmpty)
          const Text('Nothing yet. What you do with your PCs shows up here.')
        else
          for (final entry in entries) ...[
            _EntryRow(entry),
            const SizedBox(height: 10),
          ],
        const SizedBox(height: 100),
      ],
    );
  }
}

class ActivityEntry {
  const ActivityEntry(this.text, this.at, this.icon, this.color);

  final String text;
  final String at;
  final IconData icon;
  final Color color;
}

List<ActivityEntry> activityEntries(RaikoWsClient client) {
  final names = {for (final pc in client.agents) pc.id: pc.name};
  final entries = <ActivityEntry>[
    for (final command in client.commands)
      () {
        final pc = names[command.targetAgentId] ?? 'A removed PC';
        return switch (command.status) {
          'success' => ActivityEntry(
            '${commandName(command.action)}: $pc',
            command.createdAt,
            Icons.check_circle_outline_rounded,
            RaikoColors.success,
          ),
          'failed' => ActivityEntry(
            commandFailed(command.action, pc, command.output),
            command.createdAt,
            Icons.error_outline_rounded,
            RaikoColors.danger,
          ),
          _ => ActivityEntry(
            '${commandName(command.action)}: waiting for $pc',
            command.createdAt,
            Icons.schedule_rounded,
            RaikoColors.warning,
          ),
        };
      }(),
    for (final event in client.activity)
      if (event.type == 'agent.register')
        ActivityEntry(
          '${event.detail} connected',
          event.createdAt,
          Icons.computer_rounded,
          RaikoColors.textSecondary,
        )
      else if (event.type == 'agent.disconnect')
        ActivityEntry(
          '${event.detail} went off',
          event.createdAt,
          Icons.power_off_rounded,
          RaikoColors.textMuted,
        ),
  ];
  // The server sends ISO times in UTC, which sort as text.
  entries.sort((a, b) => b.at.compareTo(a.at));
  return entries.take(50).toList(growable: false);
}

class _EntryRow extends StatelessWidget {
  const _EntryRow(this.entry);

  final ActivityEntry entry;

  @override
  Widget build(BuildContext context) {
    return RaikoCard(
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          Icon(entry.icon, color: entry.color, size: 20),
          const SizedBox(width: 12),
          Expanded(child: Text(entry.text)),
          const SizedBox(width: 12),
          Text(
            formatTimestamp(entry.at),
            style: Theme.of(
              context,
            ).textTheme.bodySmall?.copyWith(color: RaikoColors.textMuted),
          ),
        ],
      ),
    );
  }
}
