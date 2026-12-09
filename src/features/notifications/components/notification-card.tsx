import { Bell, Check } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatDisplayDateTime } from '@/lib/date-format';

import type { WarehouseNotification } from '../notifications.schema';

function timeAgo(iso: string) {
  const date = new Date(iso);
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} giờ trước`;
  return formatDisplayDateTime(date);
}

interface Props { readonly item: WarehouseNotification; readonly busy: boolean; readonly canOpen: boolean;
  readonly onRead: (id: string) => void; readonly onOpen: (item: WarehouseNotification) => void }
export const NotificationCard = memo(function NotificationCard({ item, busy, canOpen, onRead, onOpen }: Props) {
  const theme = useTheme();
  const open = () => { if (!item.isRead) onRead(item.id); if (canOpen) onOpen(item); };
  return <View style={[styles.card, { backgroundColor: item.isRead ? theme.card : `${theme.primary}12`, borderColor: item.isRead ? theme.border : `${theme.primary}40` }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}. ${item.message}`}
      accessibilityHint={canOpen ? (item.isRead ? 'Mở chứng từ liên quan' : 'Mở chứng từ liên quan và đánh dấu đã đọc') : item.isRead ? undefined : 'Đánh dấu đã đọc'}
      disabled={(!canOpen && item.isRead) || busy} onPress={open}
      style={({ pressed }) => [styles.content, pressed && styles.pressed]}>
    <View style={[styles.icon, { backgroundColor: item.isRead ? theme.muted : theme.primary }]}>
      <Bell size={18} color={item.isRead ? theme.textSecondary : theme.onPrimary} />
    </View>
    <View style={styles.body}>
      <View style={styles.row}>
        <Text style={[styles.title, { color: item.isRead ? theme.textSecondary : theme.primary }]}>{item.title}</Text>
        <Text style={[styles.time, { color: theme.textSecondary }]}>{timeAgo(item.createdAt)}</Text>
        {!item.isRead && <View style={[styles.dot, { backgroundColor: theme.primary }]} />}
      </View>
      <Text numberOfLines={3} style={[styles.text, item.isRead ? { color: theme.textSecondary } : { color: theme.text, fontFamily: FontFamily.bold }]}>{item.message}</Text>
    </View>
    </Pressable>
    {!item.isRead && <Pressable accessibilityRole="button" accessibilityLabel={`Đánh dấu đã đọc: ${item.title}`} hitSlop={8}
      disabled={busy} style={[styles.readAction, { backgroundColor: theme.muted }]} onPress={() => onRead(item.id)}>
      <Check size={16} color={theme.primary} /></Pressable>}
  </View>;
});
const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 16, borderWidth: 1, borderRadius: Radius.lg }, pressed: { opacity: 0.85 },
  content: { flex: 1, flexDirection: 'row', gap: 12, minHeight: 48 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: 120, fontFamily: FontFamily.semibold, fontSize: 14, lineHeight: 21 },
  text: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 21 },
  time: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 18 },
  readAction: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
