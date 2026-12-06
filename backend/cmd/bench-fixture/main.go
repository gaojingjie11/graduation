// Command bench-fixture exports the generated replay to standard output for local experiments.
package main

import (
	"encoding/json"
	"log"
	"os"

	"ruitong-new-service/service/thesis"
)

func main() {
	dataset := thesis.NewDataset()
	if err := json.NewEncoder(os.Stdout).Encode(dataset.History); err != nil {
		log.Fatal(err)
	}
}
