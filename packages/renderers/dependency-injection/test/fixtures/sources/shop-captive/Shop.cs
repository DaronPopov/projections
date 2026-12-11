using Microsoft.Extensions.DependencyInjection;

namespace Shop;

public static class Composition
{
    /// <summary>The application's own registrations, for `dotnet-di`'s `factoryType` and `factoryMethod`.</summary>
    public static IServiceCollection Services() => new ServiceCollection().AddShop();

    public static IServiceCollection AddShop(this IServiceCollection services)
    {
        services.AddTransient<OrdersController>();
        services.AddScoped<IOrderService, OrderService>();
        services.AddSingleton<IPricingService, PricingService>();
        services.AddScoped<IOrderRepository, SqlOrderRepository>();
        services.AddScoped<IOutbox, EfOutbox>();
        services.AddScoped<ShopDbContext>();
        services.AddSingleton<IEmailSender, SendGridEmailSender>();
        services.AddSingleton<IEventSink, AuditEventSink>();
        services.AddSingleton<IClock, SystemClock>();
        return services;
    }
}

public sealed class OrdersController(IOrderService orders, IPricingService pricing);

public interface IOrderService;

public sealed class OrderService(IOrderRepository repository, IEmailSender email, IOutbox outbox, IEnumerable<IEventSink> sinks) : IOrderService;

public interface IPricingService;

public sealed class PricingService(ShopDbContext db) : IPricingService;

public interface IOrderRepository;

public sealed class SqlOrderRepository(ShopDbContext db) : IOrderRepository;

public sealed class ShopDbContext;

public interface IOutbox;

public sealed class EfOutbox(ShopDbContext db) : IOutbox;

public interface IEmailSender;

public sealed class SendGridEmailSender : IEmailSender;

public interface IEventSink;

public sealed class AuditEventSink(IClock clock) : IEventSink;

public interface IClock;

public sealed class SystemClock : IClock;
