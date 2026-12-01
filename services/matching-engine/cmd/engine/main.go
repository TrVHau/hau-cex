package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/TrVHau/hau-cex/services/matching-engine/internal/metrics"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/publisher"
	"github.com/TrVHau/hau-cex/services/matching-engine/internal/transport"
	"github.com/redis/go-redis/v9"
)

func main() {
	options, err := redis.ParseURL(os.Getenv("REDIS_URL"))
	if err != nil {
		log.Fatalf("invalid REDIS_URL: %v", err)
	}
	redisClient := redis.NewClient(options)
	pub := publisher.New(redisClient)
	consumer := transport.New(redisClient, pub)

	metricsPort := os.Getenv("ENGINE_METRICS_PORT")
	if metricsPort == "" {
		metricsPort = "9100"
	}
	metricsServer := metrics.ServeMetrics(":" + metricsPort)

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	log.Printf("Starting matching engine (metrics on :%s)...", metricsPort)

	if err := consumer.Run(ctx); err != nil {
		log.Fatalf("Error running consumer: %v", err)
	}
	shutCtx, shutCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer shutCancel()
	_ = metricsServer.Shutdown(shutCtx)
	log.Println("Shutting down matching engine...")
}
