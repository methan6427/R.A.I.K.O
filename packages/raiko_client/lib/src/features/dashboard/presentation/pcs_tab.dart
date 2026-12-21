import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../../core/network/raiko_backend_models.dart';
import '../../../core/network/raiko_ws_client.dart';
import 'helpers.dart';

/// Every PC of the account: open one, add one, remove one.
class PcsTab extends StatelessWidget {
  const PcsTab({
    super.key,
    required this.client,
    required this.onOpen,
    this.canScan = false,
    this.onAddPc,
    this.onRemove,
  });

  final RaikoWsClient client;
  final ValueChanged<RaikoAgentInfo> onOpen;
  final bool canScan;
  final VoidCallback? onAddPc;
  final ValueChanged<RaikoAgentInfo>? onRemove;

  @override
  Widget build(BuildContext context) {
    final pcs = client.agents;
    return ListView(
      physics: const BouncingScrollPhysics(),
      children: [
        const RaikoHeader(
          title: 'Your PCs',
          subtitle: 'Only your account can control them.',
        ),
        const SizedBox(height: 20),
        if (pcs.isEmpty) ...[
          if (client.hasLoadedPcs)
            AddFirstPcCard(canScan: canScan, onAddPc: onAddPc)
          else
            Text(client.lastError ?? 'Connecting...'),
        ] else ...[
          for (final pc in pcs) ...[
            _PcRow(pc: pc, onOpen: onOpen, onRemove: onRemove),
            const SizedBox(height: 12),
          ],
          const SizedBox(height: 8),
          RaikoButton(
            label: 'Add a PC',
            icon: addPcIcon(canScan: canScan),
            onPressed: onAddPc,
          ),
        ],
        const SizedBox(height: 100),
      ],
    );
  }
}

class _PcRow extends StatelessWidget {
  const _PcRow({required this.pc, required this.onOpen, this.onRemove});

  final RaikoAgentInfo pc;
  final ValueChanged<RaikoAgentInfo> onOpen;
  final ValueChanged<RaikoAgentInfo>? onRemove;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final seen = formatTimeAgo(pc.lastSeenAt);
    final state = pc.isOn
        ? 'On'
        : seen.isEmpty
        ? 'Off'
        : 'Off, last seen $seen';

    return InkWell(
      onTap: () => onOpen(pc),
      borderRadius: BorderRadius.circular(18),
      child: RaikoCard(
        child: Row(
          children: [
            Icon(
              Icons.computer_rounded,
              color: pc.isOn ? RaikoColors.success : RaikoColors.textMuted,
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(pc.name, style: text.titleMedium),
                  const SizedBox(height: 2),
                  Text(
                    '$state • ${platformName(pc.platform)}',
                    style: text.bodySmall?.copyWith(
                      color: RaikoColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
            if (onRemove != null)
              IconButton(
                tooltip: 'Remove ${pc.name}',
                icon: const Icon(Icons.delete_outline_rounded),
                color: RaikoColors.textMuted,
                onPressed: () => onRemove!(pc),
              ),
          ],
        ),
      ),
    );
  }
}
