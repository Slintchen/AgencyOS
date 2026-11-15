using Microsoft.UI.Xaml.Media;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private bool dataReady;
    private void RecordDataReady()
    {
        if (dataReady) return; dataReady = true;
        EventHandler<object>? painted = null; painted = (_, _) => { CompositionTarget.Rendering -= painted; Diagnostics.Ready("authenticated-first-frame-ms"); }; CompositionTarget.Rendering += painted;
    }
}
