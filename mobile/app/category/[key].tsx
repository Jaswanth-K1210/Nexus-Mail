import { useLocalSearchParams } from 'expo-router';
import { OpenInWeb } from '../../src/OpenInWeb';

export default function Open() {
  const { key } = useLocalSearchParams<{ key: string }>();
  return <OpenInWeb param="category" value={key} />;
}
