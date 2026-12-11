package main

// Cloud SDK sinks: AWS, Google Cloud and Azure service packages.

import "strings"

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
