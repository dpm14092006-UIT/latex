// Command vietlatex-oracle answers questions on stdin with the real Go code.
package main

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"os"

	"vietlatex-studio/backend/internal/service"
)

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(nil, 64<<20)
	output := bufio.NewWriter(os.Stdout)
	defer output.Flush()
	for scanner.Scan() {
		var question [2]string
		if err := json.Unmarshal(scanner.Bytes(), &question); err != nil {
			panic(err)
		}
		input, err := base64.StdEncoding.DecodeString(question[1])
		if err != nil {
			panic(err)
		}
		if err := json.NewEncoder(output).Encode(service.Oracle(question[0], input)); err != nil {
			panic(err)
		}
	}
	if err := scanner.Err(); err != nil {
		panic(err)
	}
}
