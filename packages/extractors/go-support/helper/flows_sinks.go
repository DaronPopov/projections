package main

// Sinks: where a request flow leaves the module. A call into one of these
// packages is a call to storage or an outside service, and traversal stops
// there. Each rule names the package (by import path prefix, so every major
// version matches) and what it reaches.

import "go/types"

// Sink kinds, the `kind` of each sink entity. Cards show a kind in sentence
// case, so these are plain words without acronyms ("Web service", not "Http api").
const (
	sinkDatabase = "database"
	sinkCache    = "cache"
	sinkSearch   = "search"
	sinkStorage  = "storage"
	sinkQueue    = "queue"
	sinkHTTP     = "web-service"
	sinkGRPC     = "service"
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
