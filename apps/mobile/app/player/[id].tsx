import PlayerScreen from '../../src/features/playback/PlayerScreen';
import { PlayerPresentationTheme } from '../../src/context/ThemeContext';
import { WithoutTouchFeedback } from '../../src/components/TouchFeedbackControls';

export default function PlayerRoute() {
  return (
    <PlayerPresentationTheme>
      <WithoutTouchFeedback>
        <PlayerScreen />
      </WithoutTouchFeedback>
    </PlayerPresentationTheme>
  );
}
