namespace TriangleAgency.Client.Core;

public static class WindowGeometry
{
    public static (int X, int Y, int Width, int Height) Fit(int workX, int workY, int workWidth, int workHeight, double scale, double xDip, double yDip, double widthDip, double heightDip, int minWidth, int minHeight)
    {
        if (!double.IsFinite(scale) || scale <= 0) scale = 1;
        if (!double.IsFinite(xDip)) xDip = 32; if (!double.IsFinite(yDip)) yDip = 32;
        if (!double.IsFinite(widthDip)) widthDip = minWidth; if (!double.IsFinite(heightDip)) heightDip = minHeight;
        workWidth = Math.Max(1, workWidth); workHeight = Math.Max(1, workHeight);
        var width = (int)Math.Min(workWidth, Math.Max(minWidth * scale, widthDip * scale)); var height = (int)Math.Min(workHeight, Math.Max(minHeight * scale, heightDip * scale));
        return (workX + (int)Math.Clamp(xDip * scale, 0, workWidth - width), workY + (int)Math.Clamp(yDip * scale, 0, workHeight - height), width, height);
    }
}
