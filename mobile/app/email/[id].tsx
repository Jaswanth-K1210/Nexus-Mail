import { useLocalSearchParams } from 'expo-router';
import { OpenInWeb } from '../../src/OpenInWeb';

export default function Open() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OpenInWeb param="email" value={id} />;
}
