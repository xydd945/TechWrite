// Standalone Swing display probe. No input hooks, file access or screen reads.
import javax.swing.JFrame;
import javax.swing.SwingUtilities;

final class DisplayCheck {
    public static void main(String[] args) throws Exception {
        SwingUtilities.invokeAndWait(() -> {
            JFrame frame = new JFrame("DigWriter X11 test");
            try {
                frame.setSize(168, 88);
                frame.setVisible(true);
                if (!frame.isShowing()) throw new IllegalStateException();
            } finally {
                frame.dispose();
            }
        });
    }
}
