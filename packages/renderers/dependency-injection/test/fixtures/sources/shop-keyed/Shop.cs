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
        services.AddScoped<IPricingService, PricingService>();
        services.AddScoped<IOrderRepository, SqlOrderRepository>();
        services.AddScoped<ShopDbContext>();
        services.AddTransient<IEmailSender, SmtpEmailSender>();
        services.AddSingleton<IEventSink, AuditEventSink>();
        services.AddSingleton<IClock, SystemClock>();
        services.AddTransient<CheckoutController>();
        services.AddKeyedSingleton<IPaymentGateway, StripePaymentGateway>("stripe");
        services.AddKeyedSingleton<IPaymentGateway, PayPalPaymentGateway>("paypal");
        services.AddScoped(typeof(IRepository<>), typeof(EfRepository<>));
        return services;
    }
}

public sealed class OrdersController(IOrderService orders, IPricingService pricing);

public interface IOrderService;

public sealed class OrderService(IOrderRepository repository, IEmailSender email, IEnumerable<IEventSink> sinks) : IOrderService;

public interface IPricingService;

public sealed class PricingService(ShopDbContext db) : IPricingService;

public interface IOrderRepository;

public sealed class SqlOrderRepository(ShopDbContext db) : IOrderRepository;

public sealed class ShopDbContext;

public interface IEmailSender;

public sealed class SmtpEmailSender : IEmailSender;

public interface IEventSink;

public sealed class AuditEventSink(IClock clock) : IEventSink;

public interface IClock;

public sealed class SystemClock : IClock;

public sealed class CheckoutController(
    [FromKeyedServices("stripe")] IPaymentGateway cards,
    [FromKeyedServices("paypal")] IPaymentGateway wallets,
    IRepository<Order> orders);

public interface IPaymentGateway;

public sealed class StripePaymentGateway(IClock clock) : IPaymentGateway;

public sealed class PayPalPaymentGateway(IClock clock) : IPaymentGateway;

public interface IRepository<T> where T : class;

public sealed class EfRepository<T>(ShopDbContext db) : IRepository<T> where T : class;

public sealed class Order;
