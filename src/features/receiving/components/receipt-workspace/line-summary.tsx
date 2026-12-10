import { Info } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { StatusPill } from '@/components/ui/status-pill';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Shared by the manual receipt form and the AI slip review so both screens look the same. */
export function LineSectionHeader({ title, count }: { readonly title: string; readonly count: number }) {
  const theme = useTheme();
  return <View style={styles.section}>
    <View style={styles.sectionHead}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{title}</Text>
      <StatusPill label={`${count} dòng`} tone="neutral" />
    </View>
    <View style={styles.note}>
      <Info size={16} color={theme.textSecondary} style={styles.noteIcon} />
      <Text style={[styles.noteText, { color: theme.textSecondary }]}>
        SL thực nhận là hàng đạt. SL từ chối nhận là phần bên giao mang về, không vào tồn kho.
      </Text>
    </View>
  </View>;
}

export interface LineStatValue {
  readonly label: string;
  readonly value: string;
  readonly unit?: string | null;
  readonly detail?: string;
}

/** The grey box of reference quantities at the top of a receipt line. */
export function LineStats({ stats }: { readonly stats: readonly LineStatValue[] }) {
  const theme = useTheme();
  return <View style={[styles.compare, { backgroundColor: theme.backgroundElement }]}>
    {stats.map((stat, index) => <View key={stat.label} style={[styles.stat, index > 0 && [styles.divided, { borderLeftColor: theme.border }]]}>
      <Text style={[styles.caption, { color: theme.textSecondary }]}>{stat.label}</Text>
      <Text style={[styles.value, { color: theme.text }]}>
        {stat.value}{stat.unit ? <Text style={[styles.unit, { color: theme.textSecondary }]}>{` ${stat.unit}`}</Text> : null}
      </Text>
      {stat.detail ? <Text style={[styles.caption, { color: theme.textSecondary }]}>{stat.detail}</Text> : null}
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 4 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  heading: { flexShrink: 1, fontFamily: FontFamily.semibold, fontSize: 18, lineHeight: 26 },
  note: { flexDirection: 'row', gap: 8 },
  noteIcon: { marginTop: 2 },
  noteText: { flex: 1, fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 20 },
  compare: { flexDirection: 'row', gap: 12, padding: 12, borderRadius: Radius.lg },
  stat: { flex: 1, gap: 4 },
  divided: { borderLeftWidth: 1, paddingLeft: 12 },
  caption: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 16 },
  value: { fontFamily: FontFamily.semibold, fontSize: 20, lineHeight: 28, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: FontFamily.regular, fontSize: 13 },
});
