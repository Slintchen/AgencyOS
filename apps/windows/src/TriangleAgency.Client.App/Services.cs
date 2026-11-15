using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public static class Services
{
    public static readonly string DataDirectory =
#if DEBUG
        Path.Combine(AppContext.BaseDirectory, "dev-profile");
#else
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TriangleAgencyClient");
#endif
    public static IHost Create()
    {
        var builder = Host.CreateApplicationBuilder();
        builder.Services.AddSingleton<ISettingsStore>(new SettingsStore(DataDirectory));
        builder.Services.AddSingleton<IStateHub, StateHub>();
        builder.Services.AddSingleton<ISessionStore, SessionStore>();
        builder.Services.AddSingleton<ICredentialStore>(new CredentialStore(Path.Combine(DataDirectory, "credentials")));
        builder.Services.AddSingleton(new SqliteCacheStore(DataDirectory));
        builder.Services.AddSingleton<ILocalProtector, LocalProtector>();
        builder.Services.AddSingleton(p => new RecoveryVault(Path.Combine(DataDirectory, "recovery"), p.GetRequiredService<ILocalProtector>()));
        builder.Services.AddHttpClient("agency", client => client.Timeout = TimeSpan.FromSeconds(15)).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        builder.Services.AddSingleton(p => new HttpTransport(p.GetRequiredService<IHttpClientFactory>().CreateClient("agency"), p.GetRequiredService<ISessionStore>()));
        builder.Services.AddSingleton<IAuthService, AuthService>();
        builder.Services.AddSingleton<WorkspaceStore>();
        builder.Services.AddSingleton<OfflineSnapshotService>();
        builder.Services.AddSingleton<ICatalogCache, CatalogCache>();
        builder.Services.AddSingleton<ITaApiClient, TaApiClient>();
        builder.Services.AddSingleton<ICoc7ApiClient, Coc7ApiClient>();
        builder.Services.AddSingleton<IPollingScheduler, PollingScheduler>();
        builder.Services.AddSingleton<IRealtimeClient, RealtimeClient>();
        builder.Services.AddSingleton<RoomSession>();
        builder.Services.AddSingleton<AnnouncementWatcher>();
        builder.Services.AddSingleton<ISurfaceRegistry, SurfaceRegistry>();
        builder.Services.AddSingleton<IWindowManager, WindowManager>();
        builder.Services.AddSingleton<IToastBus, ToastBus>();
        return builder.Build();
    }
}
