import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { ClipboardCheck } from 'lucide-react-native';

import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { FontFamily } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getApiErrorMessage } from '@/lib/api-error';

interface ConfirmationModalProps {
  readonly visible: boolean; readonly title: string; readonly description: string; readonly busy: boolean;
  readonly children?: ReactNode;
  readonly confirmLabel?: string; readonly cancelLabel?: string;
  readonly confirmDisabled?: boolean; readonly error?: Error | null; readonly onConfirm: () => void; readonly onCancel: () => void;
}
export function ConfirmationModal({ visible, title, description, busy, confirmLabel = 'Xác nhận', cancelLabel = 'Quay lại', confirmDisabled = false, children, error, onConfirm, onCancel }: ConfirmationModalProps) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  return <Modal visible={visible} transparent statusBarTranslucent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={busy ? undefined : onCancel}>
    <View style={[styles.root, { backgroundColor: theme.scrim }]}>
      <Pressable accessibilityLabel="Đóng" disabled={busy} onPress={onCancel} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[styles.card, { backgroundColor: theme.card }]}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.head}>
            <View style={[styles.icon, { backgroundColor: theme.muted }]}><ClipboardCheck size={20} color={theme.primary} /></View>
            <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
          </View>
          <Text style={[styles.text, { color: theme.textSecondary }]}>{description}</Text>
          {children}
          {error && <AlertBanner variant="destructive" title="Chưa thể ghi nhận" description={getApiErrorMessage(error)} />}
          <View style={styles.actions}>
            <View style={styles.action}><Button label={cancelLabel} variant="outline" disabled={busy} onPress={onCancel} /></View>
            <View style={styles.action}><Button label={confirmLabel} loading={busy} disabled={confirmDisabled} onPress={onConfirm} /></View>
          </View>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({ root: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 360, maxHeight: '80%', borderRadius: 20, overflow: 'hidden' },
  content: { padding: 20, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 4 }, action: { flex: 1 },
  title: { flex: 1, fontFamily: FontFamily.bold, fontSize: 17, lineHeight: 24 }, text: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 21 } });
