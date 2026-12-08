import { useLocalSearchParams } from 'expo-router';

import { ReceivingScreen } from '@/features/receiving/screens/receiving-screen';

export default function ReceivingRoute() {
  const { id, receiptId } = useLocalSearchParams<{ id: string; receiptId?: string | string[] }>();
  return <ReceivingScreen key={JSON.stringify([id, receiptId])} entryReceiptId={receiptId} documentId={typeof id === 'string' ? id : ''} mode="receiving" />;
}
