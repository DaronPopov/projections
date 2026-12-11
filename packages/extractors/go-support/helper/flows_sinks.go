package main

// Sinks: where a request flow leaves the module. A call into one of these
// packages is a call to storage or an outside service, and traversal stops
// there. Each rule names the package (by import path prefix, so every major
// version matches) and what it reaches.

import (
	"go/types"
	"net/url"
	"strings"
)

// Sink kinds, the `kind` of each sink entity.
const (
	sinkDatabase = "database"
	sinkCache    = "cache"
	sinkSearch   = "search"
	sinkStorage  = "storage"
	sinkQueue    = "queue"
	sinkHTTP     = "http-api"
	sinkGRPC     = "grpc-service"
	sinkCloud    = "cloud-service"
	sinkMail     = "mail"
)

// sqlSystem stands for the SQL database a module's drivers name (see sqlDrivers): one system, or a generic one.
const sqlSystem = "SQL database"

// outboundHTTP is the system of an HTTP client call whose host isn't a constant the flow shows.
const outboundHTTP = "Outbound HTTP"

// sinkRule classifies calls into the packages under prefix.
type sinkRule struct {
	prefix string
	kind   string
	// system is what the call reaches; sqlSystem is resolved from the module's drivers.
	system string
	client string
	// accept, when set, keeps only some calls: a package's helpers that touch nothing outside aren't sinks.
	accept func(fn *types.Func) bool
	// skip lists subpackages under prefix that are helpers (types, encodings), not clients.
	skip []string
}

// receiverIn accepts methods whose receiver is one of the named types.
func receiverIn(names ...string) func(*types.Func) bool {
	return func(fn *types.Func) bool {
		name := receiverName(fn)
		for _, candidate := range names {
			if name == candidate {
				return true
			}
		}
		return false
	}
}

// namedIn accepts functions and methods with one of these names.
func namedIn(names ...string) func(*types.Func) bool {
	return func(fn *types.Func) bool {
		for _, candidate := range names {
			if fn.Name() == candidate {
				return true
			}
		}
		return false
	}
}

// httpClientCall accepts net/http's client calls: a Client's requests and the package functions that use the default
// client. Server-side helpers (http.Error, http.Redirect, a ResponseWriter's methods) aren't outbound.
func httpClientCall(fn *types.Func) bool {
	if receiverName(fn) == "Client" {
		return true
	}
	if receiverName(fn) != "" {
		return false
	}
	switch fn.Name() {
	case "Get", "Post", "PostForm", "Head":
		return true
	}
	return false
}

// sinkRules, most specific prefix first.
var sinkRules = []sinkRule{
	{prefix: "database/sql", kind: sinkDatabase, system: sqlSystem, client: "database/sql",
		accept: receiverIn("DB", "Tx", "Conn", "Stmt", "Rows", "Row")},
	{prefix: "github.com/jmoiron/sqlx", kind: sinkDatabase, system: sqlSystem, client: "sqlx"},
	{prefix: "github.com/jackc/pgx", kind: sinkDatabase, system: "PostgreSQL", client: "pgx", skip: []string{"pgtype"}},
	{prefix: "github.com/go-pg/pg", kind: sinkDatabase, system: "PostgreSQL", client: "go-pg"},
	{prefix: "gorm.io/gorm", kind: sinkDatabase, system: sqlSystem, client: "GORM", skip: []string{"clause", "schema", "logger"}},
	{prefix: "github.com/jinzhu/gorm", kind: sinkDatabase, system: sqlSystem, client: "GORM"},
	{prefix: "xorm.io/xorm", kind: sinkDatabase, system: sqlSystem, client: "xorm"},
	{prefix: "github.com/go-xorm/xorm", kind: sinkDatabase, system: sqlSystem, client: "xorm"},
	{prefix: "github.com/uptrace/bun", kind: sinkDatabase, system: sqlSystem, client: "bun"},
	{prefix: "entgo.io/ent/dialect", kind: sinkDatabase, system: sqlSystem, client: "ent"},
	{prefix: "github.com/Masterminds/squirrel", kind: sinkDatabase, system: sqlSystem, client: "squirrel",
		accept: namedIn("Exec", "ExecContext", "Query", "QueryContext", "QueryRow", "QueryRowContext", "Scan", "ScanContext")},
	{prefix: "go.mongodb.org/mongo-driver", kind: sinkDatabase, system: "MongoDB", client: "mongo-driver", skip: []string{"bson"}},
	{prefix: "github.com/gocql/gocql", kind: sinkDatabase, system: "Cassandra", client: "gocql"},
	{prefix: "go.etcd.io/bbolt", kind: sinkDatabase, system: "bbolt", client: "bbolt"},
	{prefix: "github.com/boltdb/bolt", kind: sinkDatabase, system: "bbolt", client: "bolt"},
	{prefix: "github.com/dgraph-io/badger", kind: sinkDatabase, system: "Badger", client: "badger"},
	{prefix: "go.etcd.io/etcd/client", kind: sinkDatabase, system: "etcd", client: "etcd client"},
	{prefix: "github.com/redis/go-redis", kind: sinkCache, system: "Redis", client: "go-redis"},
	{prefix: "github.com/go-redis/redis", kind: sinkCache, system: "Redis", client: "go-redis"},
	{prefix: "github.com/gomodule/redigo", kind: sinkCache, system: "Redis", client: "redigo"},
	{prefix: "github.com/redis/rueidis", kind: sinkCache, system: "Redis", client: "rueidis"},
	{prefix: "github.com/bradfitz/gomemcache", kind: sinkCache, system: "Memcached", client: "gomemcache"},
	{prefix: "github.com/elastic/go-elasticsearch", kind: sinkSearch, system: "Elasticsearch", client: "go-elasticsearch"},
	{prefix: "github.com/olivere/elastic", kind: sinkSearch, system: "Elasticsearch", client: "olivere/elastic"},
	{prefix: "github.com/opensearch-project/opensearch-go", kind: sinkSearch, system: "OpenSearch", client: "opensearch-go"},
	{prefix: "github.com/meilisearch/meilisearch-go", kind: sinkSearch, system: "Meilisearch", client: "meilisearch-go"},
	{prefix: "net/http", kind: sinkHTTP, system: outboundHTTP, client: "net/http", accept: httpClientCall,
		skip: []string{"httptest", "httputil", "pprof", "cookiejar", "httptrace"}},
	{prefix: "github.com/go-resty/resty", kind: sinkHTTP, system: outboundHTTP, client: "resty"},
	{prefix: "github.com/hashicorp/go-retryablehttp", kind: sinkHTTP, system: outboundHTTP, client: "go-retryablehttp"},
	{prefix: "github.com/stripe/stripe-go", kind: sinkHTTP, system: "Stripe API", client: "stripe-go"},
	{prefix: "github.com/google/go-github", kind: sinkHTTP, system: "GitHub API", client: "go-github"},
	{prefix: "github.com/slack-go/slack", kind: sinkHTTP, system: "Slack API", client: "slack-go"},
	{prefix: "github.com/twilio/twilio-go", kind: sinkHTTP, system: "Twilio API", client: "twilio-go"},
	{prefix: "google.golang.org/grpc", kind: sinkGRPC, system: "gRPC", client: "grpc-go",
		accept: namedIn("Invoke", "NewStream", "NewClientStream")},
	{prefix: "github.com/segmentio/kafka-go", kind: sinkQueue, system: "Kafka", client: "kafka-go"},
	{prefix: "github.com/IBM/sarama", kind: sinkQueue, system: "Kafka", client: "sarama"},
	{prefix: "github.com/Shopify/sarama", kind: sinkQueue, system: "Kafka", client: "sarama"},
	{prefix: "github.com/confluentinc/confluent-kafka-go", kind: sinkQueue, system: "Kafka", client: "confluent-kafka-go"},
	{prefix: "github.com/twmb/franz-go", kind: sinkQueue, system: "Kafka", client: "franz-go"},
	{prefix: "github.com/nats-io/nats.go", kind: sinkQueue, system: "NATS", client: "nats.go"},
	{prefix: "github.com/rabbitmq/amqp091-go", kind: sinkQueue, system: "RabbitMQ", client: "amqp091-go"},
	{prefix: "github.com/streadway/amqp", kind: sinkQueue, system: "RabbitMQ", client: "streadway/amqp"},
	{prefix: "github.com/nsqio/go-nsq", kind: sinkQueue, system: "NSQ", client: "go-nsq"},
	{prefix: "github.com/hibiken/asynq", kind: sinkQueue, system: "Asynq", client: "asynq"},
	{prefix: "github.com/apache/pulsar-client-go", kind: sinkQueue, system: "Pulsar", client: "pulsar-client-go"},
	{prefix: "net/smtp", kind: sinkMail, system: "SMTP", client: "net/smtp"},
}

// cloudServices names the services of the cloud SDKs: AWS's `service/<name>`, Google Cloud's `cloud.google.com/go/<name>`
// and Azure's `sdk/<area>/<name>`. A service not listed is a cloud service named by its package.
var cloudServices = map[string]struct{ kind, system string }{
	"aws/s3":               {sinkStorage, "AWS S3"},
	"aws/dynamodb":         {sinkDatabase, "AWS DynamoDB"},
	"aws/rds":              {sinkDatabase, "AWS RDS"},
	"aws/sqs":              {sinkQueue, "AWS SQS"},
	"aws/sns":              {sinkQueue, "AWS SNS"},
	"aws/kinesis":          {sinkQueue, "AWS Kinesis"},
	"aws/eventbridge":      {sinkQueue, "AWS EventBridge"},
	"aws/ses":              {sinkMail, "AWS SES"},
	"aws/sesv2":            {sinkMail, "AWS SES"},
	"gcp/storage":          {sinkStorage, "Google Cloud Storage"},
	"gcp/pubsub":           {sinkQueue, "Google Cloud Pub/Sub"},
	"gcp/firestore":        {sinkDatabase, "Firestore"},
	"gcp/datastore":        {sinkDatabase, "Datastore"},
	"gcp/bigquery":         {sinkDatabase, "BigQuery"},
	"gcp/spanner":          {sinkDatabase, "Spanner"},
	"gcp/bigtable":         {sinkDatabase, "Bigtable"},
	"azure/azblob":         {sinkStorage, "Azure Blob Storage"},
	"azure/azfile":         {sinkStorage, "Azure Files"},
	"azure/azqueue":        {sinkQueue, "Azure Queue Storage"},
	"azure/azservicebus":   {sinkQueue, "Azure Service Bus"},
	"azure/azeventhubs":    {sinkQueue, "Azure Event Hubs"},
	"azure/azcosmos":       {sinkDatabase, "Azure Cosmos DB"},
	"azure/aztables":       {sinkDatabase, "Azure Tables"},
	"azure/azsecrets":      {sinkCloud, "Azure Key Vault"},
	"azure/azkeys":         {sinkCloud, "Azure Key Vault"},
	"azure/azcertificates": {sinkCloud, "Azure Key Vault"},
}

// cloudSink classifies a call into a cloud SDK's service package, or reports false.
func cloudSink(path string) (kind, system, client string, ok bool) {
	service := func(cloud, name, fallback string) (string, string, string, bool) {
		if known, ok := cloudServices[cloud+"/"+name]; ok {
			return known.kind, known.system, fallback, true
		}
		return sinkCloud, strings.TrimSpace(map[string]string{"aws": "AWS", "gcp": "Google Cloud", "azure": "Azure"}[cloud] + " " + name), fallback, true
	}
	segment := func(rest string) string { return strings.SplitN(rest, "/", 2)[0] }
	for _, aws := range []struct{ prefix, client string }{
		{"github.com/aws/aws-sdk-go-v2/service/", "aws-sdk-go-v2"},
		{"github.com/aws/aws-sdk-go/service/", "aws-sdk-go"},
	} {
		if rest, found := strings.CutPrefix(path, aws.prefix); found {
			if strings.Contains(rest, "/types") {
				return "", "", "", false
			}
			return service("aws", segment(rest), aws.client)
		}
	}
	if rest, found := strings.CutPrefix(path, "github.com/aws/aws-sdk-go-v2/feature/s3/"); found && rest != "" {
		return service("aws", "s3", "aws-sdk-go-v2")
	}
	if rest, found := strings.CutPrefix(path, "cloud.google.com/go/"); found {
		name := segment(rest)
		if name == "civil" || name == "internal" || name == "auth" || name == "iam" {
			return "", "", "", false
		}
		return service("gcp", name, "cloud.google.com/go")
	}
	if rest, found := strings.CutPrefix(path, "github.com/Azure/azure-sdk-for-go/sdk/"); found {
		parts := strings.Split(rest, "/")
		if len(parts) < 2 || parts[0] == "azcore" || parts[0] == "azidentity" || parts[0] == "internal" {
			return "", "", "", false
		}
		return service("azure", parts[1], "azure-sdk-for-go")
	}
	return "", "", "", false
}

// sinkCall is what one call into a sink package reaches, and how: reads, writes or calls.
type sinkCall struct{ kind, system, client, access string }

// under reports whether path is prefix or a package below it.
func under(path, prefix string) bool {
	return path == prefix || strings.HasPrefix(path, prefix+"/")
}

// classifySink says what a call to fn, declared outside the module, reaches, if it is a sink.
func classifySink(fn *types.Func) (sinkCall, bool) {
	if fn.Pkg() == nil {
		return sinkCall{}, false
	}
	path := fn.Pkg().Path()
	for _, rule := range sinkRules {
		if !under(path, rule.prefix) {
			continue
		}
		for _, helper := range rule.skip {
			if strings.Contains(strings.TrimPrefix(path, rule.prefix), "/"+helper) {
				return sinkCall{}, false
			}
		}
		if rule.accept != nil && !rule.accept(fn) {
			return sinkCall{}, false
		}
		return sinkCall{rule.kind, rule.system, rule.client, access(rule.kind, fn)}, true
	}
	if kind, system, client, ok := cloudSink(path); ok {
		return sinkCall{kind, system, client, access(kind, fn)}, true
	}
	if service, ok := grpcStub(fn); ok {
		return sinkCall{sinkGRPC, service, "grpc-go", accessCalls}, true
	}
	return sinkCall{}, false
}

// grpcStub recognizes a method of a generated gRPC client from another module: its last parameter is
// `...grpc.CallOption`. The service is the client type's name without `Client`, qualified by its package.
func grpcStub(fn *types.Func) (string, bool) {
	signature, ok := fn.Type().(*types.Signature)
	if !ok || signature.Recv() == nil || !signature.Variadic() {
		return "", false
	}
	last := signature.Params().At(signature.Params().Len() - 1).Type()
	slice, ok := last.(*types.Slice)
	if !ok {
		return "", false
	}
	named, ok := types.Unalias(slice.Elem()).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || named.Obj().Name() != "CallOption" || !under(named.Obj().Pkg().Path(), "google.golang.org/grpc") {
		return "", false
	}
	service := strings.TrimSuffix(receiverName(fn), "Client")
	return "gRPC " + fn.Pkg().Name() + "." + service, true
}

// receiverName is the name of a method's receiver type, without a pointer, or "" for a function.
func receiverName(fn *types.Func) string {
	signature, ok := fn.Type().(*types.Signature)
	if !ok || signature.Recv() == nil {
		return ""
	}
	t := types.Unalias(signature.Recv().Type())
	if pointer, ok := t.(*types.Pointer); ok {
		t = types.Unalias(pointer.Elem())
	}
	if named, ok := t.(*types.Named); ok {
		return named.Obj().Name()
	}
	return ""
}

// sqlDrivers maps the packages that name a SQL database (drivers and dialects a module imports) to the system.
var sqlDrivers = []struct{ prefix, system string }{
	{"github.com/lib/pq", "PostgreSQL"},
	{"github.com/jackc/pgx", "PostgreSQL"},
	{"gorm.io/driver/postgres", "PostgreSQL"},
	{"github.com/uptrace/bun/dialect/pgdialect", "PostgreSQL"},
	{"github.com/go-pg/pg", "PostgreSQL"},
	{"github.com/go-sql-driver/mysql", "MySQL"},
	{"gorm.io/driver/mysql", "MySQL"},
	{"github.com/uptrace/bun/dialect/mysqldialect", "MySQL"},
	{"github.com/mattn/go-sqlite3", "SQLite"},
	{"modernc.org/sqlite", "SQLite"},
	{"gorm.io/driver/sqlite", "SQLite"},
	{"github.com/glebarez/sqlite", "SQLite"},
	{"github.com/glebarez/go-sqlite", "SQLite"},
	{"github.com/ncruces/go-sqlite3", "SQLite"},
	{"github.com/uptrace/bun/dialect/sqlitedialect", "SQLite"},
	{"github.com/microsoft/go-mssqldb", "SQL Server"},
	{"github.com/denisenkom/go-mssqldb", "SQL Server"},
	{"gorm.io/driver/sqlserver", "SQL Server"},
	{"github.com/ClickHouse/clickhouse-go", "ClickHouse"},
}

// sqlDriverSystem names the SQL database an import names, if it is a driver or dialect.
func sqlDriverSystem(path string) (string, bool) {
	for _, driver := range sqlDrivers {
		if under(path, driver.prefix) {
			return driver.system, true
		}
	}
	return "", false
}

// urlHost is the host of an absolute http or https URL in text, or "".
func urlHost(text string) string {
	if !strings.HasPrefix(text, "http://") && !strings.HasPrefix(text, "https://") {
		return ""
	}
	parsed, err := url.Parse(text)
	if err != nil || parsed.Host == "" || strings.ContainsAny(parsed.Host, "%{}") {
		return ""
	}
	return parsed.Hostname()
}

// grpcService is the service of a gRPC full method name (`/inventory.v1.Inventory/Get`), or "".
func grpcService(text string) string {
	parts := strings.Split(text, "/")
	if len(parts) != 3 || parts[0] != "" || !strings.Contains(parts[1], ".") || parts[2] == "" {
		return ""
	}
	for _, r := range parts[1] + parts[2] {
		if !(r == '.' || r == '_' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z') {
			return ""
		}
	}
	return parts[1]
}

// The ways a flow uses a sink, each a relationship kind.
const (
	accessReads  = "reads"
	accessWrites = "writes"
	accessCalls  = "calls"
)

// stores are the sink kinds whose calls read or write: their clients' method names say which.
var stores = set(sinkDatabase, sinkCache, sinkSearch, sinkStorage, sinkQueue)

// writeVerbs and readVerbs start the names of the client methods that write and read (lowercase); a method named
// otherwise (Prepare, Begin, Where, Pipeline) only calls.
var (
	writeVerbs = []string{"exec", "insert", "create", "save", "update", "upsert", "delete", "del", "remove", "set",
		"put", "incr", "decr", "push", "lpush", "rpush", "sadd", "srem", "zadd", "zrem", "hset", "hdel", "hincr",
		"publish", "send", "produce", "write", "append", "expire", "copy", "batchwrite", "transactwrite", "store",
		"replace", "bulk", "index", "upload", "ack", "enqueue"}
	readVerbs = []string{"query", "get", "find", "first", "last", "take", "select", "scan", "count", "exists",
		"load", "read", "list", "fetch", "search", "pluck", "mget", "hget", "keys", "receive", "consume",
		"subscribe", "lrange", "zrange", "smembers", "sismember", "ttl", "head", "describe", "batchget",
		"transactget", "poll", "download", "aggregate", "distinct"}
)

// access says how a call to fn, a client of a sink of kind, uses it.
func access(kind string, fn *types.Func) string {
	if !stores[kind] {
		return accessCalls
	}
	name := strings.ToLower(fn.Name())
	for _, verb := range writeVerbs {
		if strings.HasPrefix(name, verb) {
			return accessWrites
		}
	}
	for _, verb := range readVerbs {
		if strings.HasPrefix(name, verb) {
			return accessReads
		}
	}
	return accessCalls
}

// flagRules are the feature flag SDKs whose checks gate code: the package and the methods that evaluate a flag.
var flagRules = []struct {
	prefix, provider string
	checks           func(name string) bool
}{
	{"github.com/launchdarkly/go-server-sdk", "LaunchDarkly", func(name string) bool { return strings.Contains(name, "Variation") }},
	{"gopkg.in/launchdarkly/go-server-sdk", "LaunchDarkly", func(name string) bool { return strings.Contains(name, "Variation") }},
	{"github.com/open-feature/go-sdk", "OpenFeature", func(name string) bool {
		return strings.HasSuffix(name, "Value") || strings.HasSuffix(name, "ValueDetails")
	}},
	{"github.com/Unleash/unleash-client-go", "Unleash", func(name string) bool { return name == "IsEnabled" || name == "GetVariant" }},
	{"github.com/growthbook/growthbook-golang", "GrowthBook", func(name string) bool {
		return name == "IsOn" || name == "IsOff" || name == "EvalFeature" || name == "GetFeatureValue"
	}},
	{"github.com/splitio/go-client", "Split", func(name string) bool { return strings.HasPrefix(name, "Treatment") }},
	{"github.com/configcat/go-sdk", "ConfigCat", func(name string) bool { return strings.HasPrefix(name, "Get") && strings.Contains(name, "Value") }},
	{"github.com/Flagsmith/flagsmith-go-client", "Flagsmith", func(name string) bool {
		return name == "IsFeatureEnabled" || name == "GetFeatureValue"
	}},
	{"github.com/posthog/posthog-go", "PostHog", func(name string) bool { return name == "IsFeatureEnabled" || name == "GetFeatureFlag" }},
}

// flagCheck says whether a call to fn evaluates a feature flag, and with which provider.
func flagCheck(fn *types.Func) (string, bool) {
	path := fn.Pkg().Path()
	for _, rule := range flagRules {
		if under(path, rule.prefix) && rule.checks(fn.Name()) {
			return rule.provider, true
		}
	}
	return "", false
}
