import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';

import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface SkeletonProps {
  readonly width?: DimensionValue;
  readonly height?: number;
  readonly radius?: number;
  readonly style?: StyleProp<ViewStyle>;
}

/** Placeholder block with a soft pulse, used while content loads. Hidden from screen readers. */
export function Skeleton({ width = '100%', height = 16, radius = Radius.md, style }: SkeletonProps) {
  const theme = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.55));

  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.55, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View importantForAccessibility="no-hide-descendants" style={[{ width, height, borderRadius: radius, opacity, backgroundColor: theme.backgroundSelected }, style]} />;
}

/** Card-shaped skeleton group so loading screens keep the final layout and do not jump. */
export function SkeletonCard({ lines = 3 }: { readonly lines?: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Skeleton width="55%" height={20} />
      <Skeleton width={110} height={24} radius={Radius.lg} />
      {Array.from({ length: lines }, (_, index) => <Skeleton key={index} width={index % 2 ? '70%' : '100%'} height={14} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 16, borderWidth: 1, borderRadius: Radius.xl },
});
