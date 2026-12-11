using Microsoft.Extensions.DependencyInjection;

namespace Shop;

public static class Composition
{
    /// <summary>The application's own registrations, for `dotnet-di`'s `factoryType` and `factoryMethod`.</summary>
    public static IServiceCollection Services() => new ServiceCollection().AddShop();

    public static IServiceCollection AddShop(this IServiceCollection services)
    {
        services.AddScoped<ShopDbContext>();
        services.AddScoped<ITenantContext, TenantContext>();
        services.AddSingleton<IClock, SystemClock>();
        services.AddSingleton<ILogSink, ConsoleLogSink>();
        services.AddSingleton<IHttpGateway, HttpGateway>();
        services.AddSingleton<IEventBus, InMemoryEventBus>();
        services.AddTransient<ICatalogController, CatalogController>();
        services.AddScoped<ICatalogService, CatalogService>();
        services.AddScoped<ICatalogRepository, CatalogRepository>();
        services.AddTransient<ICatalogValidator, CatalogValidator>();
        services.AddSingleton<ICatalogRules, CatalogRules>();
        services.AddSingleton<ICatalogClient, CatalogClient>();
        services.AddScoped<ICatalogCache, CatalogCache>();
        services.AddScoped<ICatalogProjection, CatalogProjection>();
        services.AddTransient<IOrdersController, OrdersController>();
        services.AddScoped<IOrdersService, OrdersService>();
        services.AddScoped<IOrdersRepository, OrdersRepository>();
        services.AddTransient<IOrdersValidator, OrdersValidator>();
        services.AddSingleton<IOrdersRules, OrdersRules>();
        services.AddSingleton<IOrdersClient, OrdersClient>();
        services.AddSingleton<IOrdersCache, OrdersCache>();
        services.AddScoped<IOrdersProjection, OrdersProjection>();
        services.AddTransient<IBillingController, BillingController>();
        services.AddSingleton<IBillingService, BillingService>();
        services.AddScoped<IBillingRepository, BillingRepository>();
        services.AddTransient<IBillingValidator, BillingValidator>();
        services.AddSingleton<IBillingRules, BillingRules>();
        services.AddSingleton<IBillingClient, BillingClient>();
        services.AddSingleton<IBillingCache, BillingCache>();
        services.AddScoped<IBillingProjection, BillingProjection>();
        services.AddTransient<IShippingController, ShippingController>();
        services.AddScoped<IShippingService, ShippingService>();
        services.AddScoped<IShippingRepository, ShippingRepository>();
        services.AddScoped<IShippingValidator, ShippingValidator>();
        services.AddSingleton<IShippingRules, ShippingRules>();
        services.AddSingleton<IShippingClient, ShippingClient>();
        services.AddSingleton<IShippingCache, ShippingCache>();
        services.AddScoped<IShippingProjection, ShippingProjection>();
        services.AddTransient<IAccountsController, AccountsController>();
        services.AddScoped<IAccountsService, AccountsService>();
        services.AddScoped<IAccountsRepository, AccountsRepository>();
        services.AddTransient<IAccountsValidator, AccountsValidator>();
        services.AddSingleton<IAccountsRules, AccountsRules>();
        services.AddSingleton<IAccountsClient, CachedAccountsClient>();
        services.AddSingleton<IAccountsCache, AccountsCache>();
        services.AddScoped<IAccountsProjection, AccountsProjection>();
        services.AddTransient<ISearchController, SearchController>();
        services.AddScoped<ISearchService, SearchService>();
        services.AddScoped<ISearchRepository, SearchRepository>();
        services.AddTransient<ISearchValidator, SearchValidator>();
        services.AddSingleton<ISearchRules, SearchRules>();
        services.AddSingleton<ISearchClient, SearchClient>();
        services.AddSingleton<ISearchCache, SearchCache>();
        services.AddScoped<ISearchProjection, SearchProjection>();
        services.AddTransient<ILoyaltyController, LoyaltyController>();
        services.AddScoped<ILoyaltyService, LoyaltyService>();
        services.AddScoped<ILoyaltyRepository, LoyaltyRepository>();
        services.AddTransient<ILoyaltyValidator, LoyaltyValidator>();
        services.AddSingleton<ILoyaltyRules, LoyaltyRules>();
        services.AddSingleton<ILoyaltyClient, LoyaltyClient>();
        services.AddSingleton<ILoyaltyCache, LoyaltyCache>();
        services.AddScoped<ILoyaltyProjection, LoyaltyProjection>();
        return services;
    }
}

public sealed class ShopDbContext;

public interface ITenantContext;

public sealed class TenantContext : ITenantContext;

public interface IClock;

public sealed class SystemClock : IClock;

public interface ILogSink;

public sealed class ConsoleLogSink : ILogSink;

public interface IHttpGateway;

public sealed class HttpGateway(ILogSink log) : IHttpGateway;

public interface IEventBus;

public sealed class InMemoryEventBus(ILogSink log) : IEventBus;

public interface ICatalogController;

public sealed class CatalogController(ICatalogService service, ICatalogValidator validator) : ICatalogController;

public interface ICatalogService;

public sealed class CatalogService(ICatalogRepository repository, ICatalogClient client, IEventBus events, ITenantContext tenant) : ICatalogService;

public interface ICatalogRepository;

public sealed class CatalogRepository(ShopDbContext db, ICatalogCache cache) : ICatalogRepository;

public interface ICatalogValidator;

public sealed class CatalogValidator(ICatalogRules rules) : ICatalogValidator;

public interface ICatalogRules;

public sealed class CatalogRules(IClock clock) : ICatalogRules;

public interface ICatalogClient;

public sealed class CatalogClient(IHttpGateway http) : ICatalogClient;

public interface ICatalogCache;

public sealed class CatalogCache(IClock clock) : ICatalogCache;

public interface ICatalogProjection;

public sealed class CatalogProjection(ICatalogRepository repository, ILogSink log) : ICatalogProjection;

public interface IOrdersController;

public sealed class OrdersController(IOrdersService service, IOrdersValidator validator) : IOrdersController;

public interface IOrdersService;

public sealed class OrdersService(IOrdersRepository repository, IOrdersClient client, IEventBus events, ITenantContext tenant, ICatalogService catalog, IBillingService billing, ILoyaltyService loyalty) : IOrdersService;

public interface IOrdersRepository;

public sealed class OrdersRepository(ShopDbContext db, IOrdersCache cache) : IOrdersRepository;

public interface IOrdersValidator;

public sealed class OrdersValidator(IOrdersRules rules) : IOrdersValidator;

public interface IOrdersRules;

public sealed class OrdersRules(IClock clock) : IOrdersRules;

public interface IOrdersClient;

public sealed class OrdersClient(IHttpGateway http) : IOrdersClient;

public interface IOrdersCache;

public sealed class OrdersCache(IClock clock) : IOrdersCache;

public interface IOrdersProjection;

public sealed class OrdersProjection(IOrdersRepository repository, ILogSink log) : IOrdersProjection;

public interface IBillingController;

public sealed class BillingController(IBillingService service, IBillingValidator validator) : IBillingController;

public interface IBillingService;

public sealed class BillingService(IBillingRepository repository, IBillingClient client, IEventBus events, ITenantContext tenant) : IBillingService;

public interface IBillingRepository;

public sealed class BillingRepository(ShopDbContext db, IBillingCache cache) : IBillingRepository;

public interface IBillingValidator;

public sealed class BillingValidator(IBillingRules rules) : IBillingValidator;

public interface IBillingRules;

public sealed class BillingRules(IClock clock) : IBillingRules;

public interface IBillingClient;

public sealed class BillingClient(IHttpGateway http) : IBillingClient;

public interface IBillingCache;

public sealed class BillingCache(IClock clock) : IBillingCache;

public interface IBillingProjection;

public sealed class BillingProjection(IBillingRepository repository, ILogSink log) : IBillingProjection;

public interface IShippingController;

public sealed class ShippingController(IShippingService service, IShippingValidator validator) : IShippingController;

public interface IShippingService;

public sealed class ShippingService(IShippingRepository repository, IShippingClient client, IEventBus events, ITenantContext tenant, IOrdersService orders) : IShippingService;

public interface IShippingRepository;

public sealed class ShippingRepository(ShopDbContext db, IShippingCache cache) : IShippingRepository;

public interface IShippingValidator;

public sealed class ShippingValidator(IShippingRules rules) : IShippingValidator;

public interface IShippingRules;

public sealed class ShippingRules(IClock clock) : IShippingRules;

public interface IShippingClient;

public sealed class ShippingClient(IHttpGateway http) : IShippingClient;

public interface IShippingCache;

public sealed class ShippingCache(IClock clock) : IShippingCache;

public interface IShippingProjection;

public sealed class ShippingProjection(IShippingRepository repository, ILogSink log) : IShippingProjection;

public interface IAccountsController;

public sealed class AccountsController(IAccountsService service, IAccountsValidator validator) : IAccountsController;

public interface IAccountsService;

public sealed class AccountsService(IAccountsRepository repository, IAccountsClient client, IEventBus events, ITenantContext tenant) : IAccountsService;

public interface IAccountsRepository;

public sealed class AccountsRepository(ShopDbContext db, IAccountsCache cache) : IAccountsRepository;

public interface IAccountsValidator;

public sealed class AccountsValidator(IAccountsRules rules) : IAccountsValidator;

public interface IAccountsRules;

public sealed class AccountsRules(IClock clock) : IAccountsRules;

public interface IAccountsClient;

public sealed class CachedAccountsClient(IHttpGateway http) : IAccountsClient;

public interface IAccountsCache;

public sealed class AccountsCache(IClock clock) : IAccountsCache;

public interface IAccountsProjection;

public sealed class AccountsProjection(IAccountsRepository repository, ILogSink log) : IAccountsProjection;

public interface ISearchController;

public sealed class SearchController(ISearchService service, ISearchValidator validator) : ISearchController;

public interface ISearchService;

public sealed class SearchService(ISearchRepository repository, ISearchClient client, IEventBus events, ITenantContext tenant) : ISearchService;

public interface ISearchRepository;

public sealed class SearchRepository(ShopDbContext db, ISearchCache cache) : ISearchRepository;

public interface ISearchValidator;

public sealed class SearchValidator(ISearchRules rules) : ISearchValidator;

public interface ISearchRules;

public sealed class SearchRules(IClock clock) : ISearchRules;

public interface ISearchClient;

public sealed class SearchClient(IHttpGateway http) : ISearchClient;

public interface ISearchCache;

public sealed class SearchCache(IClock clock) : ISearchCache;

public interface ISearchProjection;

public sealed class SearchProjection(ISearchRepository repository, ILogSink log) : ISearchProjection;

public interface ILoyaltyController;

public sealed class LoyaltyController(ILoyaltyService service, ILoyaltyValidator validator) : ILoyaltyController;

public interface ILoyaltyService;

public sealed class LoyaltyService(ILoyaltyRepository repository, ILoyaltyClient client, IEventBus events, ITenantContext tenant) : ILoyaltyService;

public interface ILoyaltyRepository;

public sealed class LoyaltyRepository(ShopDbContext db, ILoyaltyCache cache) : ILoyaltyRepository;

public interface ILoyaltyValidator;

public sealed class LoyaltyValidator(ILoyaltyRules rules) : ILoyaltyValidator;

public interface ILoyaltyRules;

public sealed class LoyaltyRules(IClock clock) : ILoyaltyRules;

public interface ILoyaltyClient;

public sealed class LoyaltyClient(IHttpGateway http) : ILoyaltyClient;

public interface ILoyaltyCache;

public sealed class LoyaltyCache(IClock clock) : ILoyaltyCache;

public interface ILoyaltyProjection;

public sealed class LoyaltyProjection(ILoyaltyRepository repository, ILogSink log) : ILoyaltyProjection;
